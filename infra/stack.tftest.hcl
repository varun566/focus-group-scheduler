# Checks the plan with a fake AWS provider, so no account or credentials are needed.
mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b", "us-east-1c"] }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      address            = "db.example.internal"
      master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:db" }]
    }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/mock/1" }
  }
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/mock/1" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:us-east-1:123456789012:mock" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:us-east-1:123456789012:task-definition/mock:1" }
  }
}

variables {
  allowed_cidrs = ["203.0.113.7/32"]
}

run "stack" {
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.high_5xx_rate.threshold == 1 &&
      aws_cloudwatch_metric_alarm.high_p95_latency.threshold == 0.15 &&
      aws_cloudwatch_metric_alarm.booking_failure_spike.threshold == 100
    )
    error_message = "An alarm threshold differs from the spec or its runbook."
  }
  assert {
    condition = alltrue([
      for a in [
        aws_cloudwatch_metric_alarm.high_5xx_rate,
        aws_cloudwatch_metric_alarm.high_p95_latency,
        aws_cloudwatch_metric_alarm.booking_failure_spike,
      ] : fileexists("../docs/runbooks/${a.alarm_name}.md")
    ])
    error_message = "Every alarm needs a runbook named after it."
  }
  assert {
    condition = (
      !aws_db_instance.main.publicly_accessible &&
      aws_vpc_security_group_ingress_rule.db_from_app.referenced_security_group_id == aws_security_group.app.id &&
      aws_vpc_security_group_ingress_rule.app_from_alb.referenced_security_group_id == aws_security_group.alb.id
    )
    error_message = "Only the app may reach the database, and only the load balancer may reach the app."
  }
  assert {
    condition     = !strcontains(jsonencode(jsondecode(aws_ecs_task_definition.app.container_definitions)[0].environment), "PASSWORD")
    error_message = "The password must come from Secrets Manager, not from a plain variable."
  }
}

run "http_without_certificate" {
  assert {
    condition = (
      aws_lb_listener.http.port == 80 &&
      aws_lb_listener.http.default_action[0].type == "forward" &&
      aws_lb_listener.http.default_action[0].target_group_arn == aws_lb_target_group.app.arn &&
      length(aws_lb_listener.http.default_action[0].redirect) == 0
    )
    error_message = "Without a certificate, port 80 must forward to the app."
  }
  assert {
    condition     = length(aws_lb_listener.https) == 0 && length(aws_vpc_security_group_ingress_rule.alb_https) == 0
    error_message = "Without a certificate, nothing may listen on or open port 443."
  }
  assert {
    condition     = output.url == "http://${aws_lb.main.dns_name}"
    error_message = "Without a certificate, the url must use http."
  }
}

run "https_with_certificate" {
  variables {
    allowed_cidrs   = ["203.0.113.7/32", "198.51.100.0/24"]
    certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
  }
  assert {
    condition = (
      aws_lb_listener.https[0].port == 443 &&
      aws_lb_listener.https[0].protocol == "HTTPS" &&
      aws_lb_listener.https[0].certificate_arn == var.certificate_arn &&
      aws_lb_listener.https[0].ssl_policy == "ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09" &&
      aws_lb_listener.https[0].default_action[0].type == "forward" &&
      aws_lb_listener.https[0].default_action[0].target_group_arn == aws_lb_target_group.app.arn
    )
    error_message = "With a certificate, port 443 must forward to the app over TLS 1.2 or 1.3."
  }
  assert {
    condition = (
      aws_lb_listener.http.default_action[0].type == "redirect" &&
      aws_lb_listener.http.default_action[0].redirect[0].protocol == "HTTPS" &&
      aws_lb_listener.http.default_action[0].redirect[0].port == "443" &&
      aws_lb_listener.http.default_action[0].redirect[0].status_code == "HTTP_301"
    )
    error_message = "With a certificate, port 80 must redirect to HTTPS with a 301."
  }
  assert {
    condition = (
      toset([for r in aws_vpc_security_group_ingress_rule.alb_https : r.cidr_ipv4]) == toset(var.allowed_cidrs) &&
      alltrue([for r in aws_vpc_security_group_ingress_rule.alb_https : r.from_port == 443 && r.to_port == 443])
    )
    error_message = "Port 443 must be open to allowed_cidrs and nobody else."
  }
  assert {
    condition     = output.url == "https://${aws_lb.main.dns_name}"
    error_message = "With a certificate, the url must use https."
  }
}

run "refuses_bad_certificate_arn" {
  command = plan
  variables {
    certificate_arn = "arn:aws:iam::123456789012:server-certificate/example"
  }
  expect_failures = [var.certificate_arn]
}

run "refuses_open_access" {
  command = plan
  variables {
    allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.allowed_cidrs]
}
