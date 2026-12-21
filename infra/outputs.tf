output "url" {
  description = "Load balancer address. With HTTPS, the certificate must match the domain you point at the load balancer, so open that domain instead: browsers reject the certificate on this address."
  value       = "${var.certificate_arn == null ? "http" : "https"}://${aws_lb.main.dns_name}"
}

output "ecr_repository_url" {
  value = aws_ecr_repository.app.repository_url
}
