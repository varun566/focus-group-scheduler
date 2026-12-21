variable "region" {
  type    = string
  default = "us-east-1"
}

variable "allowed_cidrs" {
  description = "Who may reach the load balancer. The API has no login, so use your own address, such as [\"203.0.113.7/32\"]."
  type        = list(string)
  validation {
    condition     = length(var.allowed_cidrs) > 0 && !contains(var.allowed_cidrs, "0.0.0.0/0")
    error_message = "List specific addresses. The API has no login, so do not open it to 0.0.0.0/0."
  }
}

variable "certificate_arn" {
  description = "Optional ACM certificate for HTTPS. It must already be issued, in the same region as the load balancer."
  type        = string
  default     = null
  validation {
    condition     = var.certificate_arn == null || can(regex("^arn:aws[a-z-]*:acm:[a-z0-9-]+:[0-9]{12}:certificate/[A-Za-z0-9-]+$", var.certificate_arn))
    error_message = "Use the ARN of an ACM certificate, such as arn:aws:acm:us-east-1:123456789012:certificate/<id>."
  }
}

variable "image_tag" {
  type    = string
  default = "latest"
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "alarm_email" {
  description = "Optional address for alarm notifications. AWS sends a link to confirm it."
  type        = string
  default     = null
}
