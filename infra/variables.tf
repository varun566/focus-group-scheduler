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
