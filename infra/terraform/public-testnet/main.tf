# Terraform: Zekko Public Testnet
# 4 seed nodes + auto-scaling validator group

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" { region = var.aws_region }

resource "aws_vpc" "zekko_testnet" {
  cidr_block = "10.1.0.0/16"
  tags = { Name = "zekko-public-testnet" }
}

resource "aws_subnet" "zekko_subnet" {
  vpc_id            = aws_vpc.zekko_testnet.id
  cidr_block        = "10.1.1.0/24"
  availability_zone = "${var.aws_region}a"
}

# 4 Seed nodes
resource "aws_instance" "seed" {
  count         = 4
  ami           = var.ami_id
  instance_type = "c6i.2xlarge"
  subnet_id     = aws_subnet.zekko_subnet.id

  user_data = templatefile("${path.module}/user-data.sh", {
    is_seed = true
    genesis_hash = var.genesis_hash
  })

  tags = { Name = "zekko-seed-${count.index}" }
}

# Auto-scaling group for validators
resource "aws_autoscaling_group" "validators" {
  min_size         = 4
  max_size         = 32
  desired_capacity = 16
  launch_template  = aws_launch_template.validator.id
  vpc_zone_identifier = [aws_subnet.zekko_subnet.id]

  tag {
    key                 = "Name"
    value               = "zekko-validator"
    propagate_at_launch = true
  }
}

resource "aws_launch_template" "validator" {
  name_prefix   = "zekko-validator-"
  image_id      = var.ami_id
  instance_type = "c6i.2xlarge"

  user_data = base64encode(templatefile("${path.module}/user-data.sh", {
    is_seed = false
    genesis_hash = var.genesis_hash
  }))
}
