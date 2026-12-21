resource "aws_db_instance" "main" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = "16"
  instance_class = "db.t4g.micro"

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  db_name  = "scheduler"
  username = "scheduler"
  # RDS creates the password in Secrets Manager, so it is never in Terraform state.
  manage_master_user_password = true

  db_subnet_group_name   = module.vpc.database_subnet_group_name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false

  # This stack is destroyed after measuring. Change these three for real data.
  backup_retention_period = 0
  skip_final_snapshot     = true
  deletion_protection     = false
}
