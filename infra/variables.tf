variable "aws_region" {
  description = "Region everything is created in."
  type        = string
  default     = "af-south-1"
}

variable "project_name" {
  description = "Prefix for resource names."
  type        = string
  default     = "echo"
}

variable "instance_type" {
  description = <<-EOT
    EC2 size. t3.small (2 vCPU / 2 GB) is enough for Redis + the backend and,
    unlike t4g, matches a normal x86_64 laptop so `docker build` needs no
    emulation. t4g.small is ~$5/mo cheaper but its arm64 image has to be
    cross-built (or built in CI).
  EOT
  type        = string
  default     = "t3.small"
}

variable "root_volume_gb" {
  description = "Root EBS size in GB. Docker images are the main consumer."
  type        = number
  default     = 20
}

variable "ssh_cidr_blocks" {
  description = <<-EOT
    CIDRs allowed to SSH (port 22). Leave empty to disable SSH entirely and
    use `aws ssm start-session --target <instance-id>` instead.
  EOT
  type        = list(string)
  default     = []
}
