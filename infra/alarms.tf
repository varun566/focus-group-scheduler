resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == null ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "high_5xx_rate" {
  alarm_name          = "high-5xx-rate"
  alarm_description   = "More than 1% of requests failed over 5 minutes. Runbook: docs/runbooks/high-5xx-rate.md"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 1
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]

  metric_query {
    id    = "error_percent"
    label = "5xx percent"
    # RequestCount leaves out requests that found no healthy task, so the load
    # balancer's own errors are added to the total. FILL covers minutes without data.
    expression  = "100 * (FILL(app_errors, 0) + FILL(lb_errors, 0)) / (FILL(requests, 0) + FILL(lb_errors, 0))"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = {
      app_errors = "HTTPCode_Target_5XX_Count"
      lb_errors  = "HTTPCode_ELB_5XX_Count"
      requests   = "RequestCount"
    }
    content {
      id = metric_query.key
      metric {
        namespace   = "AWS/ApplicationELB"
        metric_name = metric_query.value
        stat        = "Sum"
        period      = 300
        dimensions  = { LoadBalancer = aws_lb.main.arn_suffix }
      }
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "high_p95_latency" {
  alarm_name                            = "high-p95-latency"
  alarm_description                     = "p95 response time above 150 ms over 5 minutes. Runbook: docs/runbooks/high-p95-latency.md"
  namespace                             = "AWS/ApplicationELB"
  metric_name                           = "TargetResponseTime"
  dimensions                            = { LoadBalancer = aws_lb.main.arn_suffix }
  extended_statistic                    = "p95"
  period                                = 300
  evaluation_periods                    = 1
  comparison_operator                   = "GreaterThanThreshold"
  threshold                             = 0.15 # seconds
  treat_missing_data                    = "notBreaching"
  evaluate_low_sample_count_percentiles = "ignore"
  alarm_actions                         = [aws_sns_topic.alarms.arn]
  ok_actions                            = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "booking_failure_spike" {
  alarm_name          = "booking-failure-spike"
  alarm_description   = "More than 100 failed bookings in 5 minutes. Runbook: docs/runbooks/booking-failure-spike.md"
  namespace           = "FocusGroupScheduler" # set in otel-collector.yaml
  metric_name         = "booking_failures"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 100
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}
