output "api_url" {
  description = "Public HTTPS base URL for the API. Use this as NEXT_PUBLIC_API_URL_PRODUCTION and NEXT_PUBLIC_WS_URL on Vercel."
  value       = "https://${aws_cloudfront_distribution.api.domain_name}"
}

output "cloudfront_domain" {
  description = "CloudFront hostname without the scheme."
  value       = aws_cloudfront_distribution.api.domain_name
}

output "instance_id" {
  description = "EC2 instance id — target for SSM commands and sessions."
  value       = aws_instance.backend.id
}

output "elastic_ip" {
  description = "Stable public IP of the backend box."
  value       = aws_eip.backend.public_ip
}

output "ecr_repository_url" {
  description = "Push the backend image here (see deploy/aws/deploy.sh)."
  value       = aws_ecr_repository.backend.repository_url
}

output "ssh_via_ssm" {
  description = "Shell onto the instance without opening port 22."
  value       = "aws ssm start-session --target ${aws_instance.backend.id} --region ${var.aws_region}"
}
