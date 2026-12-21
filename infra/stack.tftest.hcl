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

run "refuses_open_access" {
  command = plan
  variables {
    allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.allowed_cidrs]
}
