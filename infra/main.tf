# ---------------------------------------------------------------------------
# Echo backend infrastructure
#
# What this creates (and nothing else):
#   - an Amazon Linux 2023 EC2 instance running Docker (Redis + backend live
#     in containers on it; the database stays on Prisma Postgres)
#   - a stable public IP, so the CloudFront origin never changes
#   - a security group that only lets CloudFront reach port 3000 (no SSH)
#   - an IAM role for SSM (shell access without SSH keys) and ECR (image pulls)
#   - an ECR repository for the backend image (with a lifecycle policy)
#   - a CloudFront distribution that gives us HTTPS/WSS on *.cloudfront.net,
#     which is why no domain is needed
#   - a shared secret header so only YOUR distribution can use the origin
#
# The Next.js app is deployed separately to Vercel and talks to CloudFront.
# ---------------------------------------------------------------------------

terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = var.project_name
      ManagedBy = "terraform"
    }
  }
}

# ---- Base networking -------------------------------------------------------
# The account's default VPC keeps this cheap and simple for a portfolio deploy.
# If your account has no default VPC in var.aws_region, create one first
# (`aws ec2 create-default-vpc`) or swap these for your own vpc/subnet ids.
data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

# ---- Amazon Linux 2023 (x86_64) --------------------------------------------
# AWS publishes the current AL2023 AMI id as an SSM public parameter.
data "aws_ssm_parameter" "al2023" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

# ---- CloudFront edge IP ranges ---------------------------------------------
# AWS-maintained list of the addresses CloudFront connects *from*. Using it
# means port 3000 is unreachable from the internet directly, yet CloudFront
# can still proxy to the box. Note: this list proves "some CloudFront
# distribution", not "my distribution" -- see the origin secret below.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  filter {
    name   = "prefix-list-name"
    values = ["com.amazonaws.global.cloudfront.origin-facing"]
  }
}

# ---- Origin secret ----------------------------------------------------------
# CloudFront adds this header to every origin request. The backend must reject
# requests where X-Origin-Verify doesn't match, otherwise anyone can create
# their own CloudFront distribution pointing at this origin.
resource "random_password" "origin_verify" {
  length  = 48
  special = false
}

# ---- Security group --------------------------------------------------------
resource "aws_security_group" "backend" {
  name_prefix = "${var.project_name}-backend-"
  description = "Echo backend: admin access over SSM"
  vpc_id      = data.aws_vpc.default.id

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "cloudfront_api" {
  security_group_id = aws_security_group.backend.id
  description       = "HTTP API + WebSocket, from CloudFront edges only"
  ip_protocol       = "tcp"
  from_port         = 3000
  to_port           = 3000
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
}

# Empty by default: use `aws ssm start-session` instead of SSH.
resource "aws_vpc_security_group_ingress_rule" "ssh" {
  for_each = toset(var.ssh_cidr_blocks)

  security_group_id = aws_security_group.backend.id
  description       = "Optional SSH, only if ssh_cidr_blocks is set"
  ip_protocol       = "tcp"
  from_port         = 22
  to_port           = 22
  cidr_ipv4         = each.value
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.backend.id
  description       = "Outbound: Prisma Postgres, Cloudinary, SMTP, ECR, SSM"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# ---- IAM: SSM (no SSH keys) + ECR read -------------------------------------
resource "aws_iam_role" "backend" {
  name = "${var.project_name}-backend"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.backend.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy_attachment" "ecr" {
  role       = aws_iam_role.backend.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

resource "aws_iam_instance_profile" "backend" {
  name = "${var.project_name}-backend"
  role = aws_iam_role.backend.name
}

# ---- ECR repository ---------------------------------------------------------
resource "aws_ecr_repository" "backend" {
  name                 = "${var.project_name}-backend"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  # Lets `terraform destroy` remove the repo even when it still holds images.
  force_delete = true
}

resource "aws_ecr_lifecycle_policy" "backend" {
  repository = aws_ecr_repository.backend.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep only the 10 most recent images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 10
      }
      action = { type = "expire" }
    }]
  })
}

# ---- EC2 instance -----------------------------------------------------------
resource "aws_instance" "backend" {
  ami                    = data.aws_ssm_parameter.al2023.insecure_value
  instance_type          = var.instance_type
  subnet_id              = sort(data.aws_subnets.default.ids)[0]
  vpc_security_group_ids = [aws_security_group.backend.id]
  iam_instance_profile   = aws_iam_instance_profile.backend.name
  user_data              = file("${path.module}/user-data.sh")

  # Re-run user-data if the script changes (replaces the instance).
  # WARNING: Redis data lives on this box, so a replacement wipes it.
  user_data_replace_on_change = true

  root_block_device {
    volume_size = var.root_volume_gb
    volume_type = "gp3"
    encrypted   = true
  }

  metadata_options {
    http_tokens = "required" # IMDSv2 only
  }

  tags = {
    Name = "${var.project_name}-backend"
  }

  lifecycle {
    # A new AL2023 release must not silently replace the instance.
    # To upgrade the OS on purpose: terraform apply -replace=aws_instance.backend
    ignore_changes = [ami]
  }
}

# ---- Stable public IP -------------------------------------------------------
resource "aws_eip" "backend" {
  domain = "vpc"

  tags = {
    Name = "${var.project_name}-backend"
  }
}

resource "aws_eip_association" "backend" {
  instance_id   = aws_instance.backend.id
  allocation_id = aws_eip.backend.id
}

# ---- CloudFront: HTTPS + WSS without a domain ------------------------------
resource "aws_cloudfront_distribution" "api" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "${var.project_name} API and WebSocket"
  price_class         = "PriceClass_All"
  wait_for_deployment = false

  origin {
    # The Elastic IP's public DNS name is stable for the life of the IP.
    domain_name = aws_eip.backend.public_dns
    origin_id   = "echo-ec2"

    custom_header {
      name  = "X-Origin-Verify"
      value = random_password.origin_verify.result
    }

    custom_origin_config {
      http_port              = 3000
      https_port             = 443
      origin_protocol_policy = "http-only" # plaintext over the public internet (no cert/domain on the origin)
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = "echo-ec2"
    viewer_protocol_policy = "redirect-to-https"

    # Socket.IO needs GET (upgrade) and the API needs everything else.
    allowed_methods = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods  = ["GET", "HEAD"] # required by the provider; irrelevant with caching disabled

    # AWS managed policies: never cache, forward every header/cookie/query.
    # Without AllViewer the Origin header is dropped and CORS fails.
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" # Managed-CachingDisabled
    origin_request_policy_id = "216adef6-5c7f-47e4-b989-5492eafa07d3" # Managed-AllViewer
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    # Free *.cloudfront.net certificate — the reason no domain is required.
    cloudfront_default_certificate = true
    minimum_protocol_version       = "TLSv1"
  }

  depends_on = [aws_eip_association.backend]
}

# ---- Outputs ----------------------------------------------------------------
# Give this value to the backend (e.g. ORIGIN_VERIFY_SECRET env var) and
# reject any request whose X-Origin-Verify header doesn't match it.
# Read it with: terraform output -raw origin_verify_secret
output "origin_verify_secret" {
  value     = random_password.origin_verify.result
  sensitive = true
}