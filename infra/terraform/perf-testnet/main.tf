# Terraform configuration for Zekko performance testnet
# 16 × c6i.4xlarge EC2 instances for validator nodes

terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# VPC and networking
resource "aws_vpc" "zekko_perf" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = {
    Name = "zekko-perf-testnet"
  }
}

resource "aws_internet_gateway" "zekko_gw" {
  vpc_id = aws_vpc.zekko_perf.id

  tags = {
    Name = "zekko-perf-igw"
  }
}

resource "aws_subnet" "zekko_subnet" {
  vpc_id            = aws_vpc.zekko_perf.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "${var.aws_region}a"

  tags = {
    Name = "zekko-perf-subnet"
  }
}

resource "aws_route_table" "zekko_rt" {
  vpc_id = aws_vpc.zekko_perf.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.zekko_gw.id
  }

  tags = {
    Name = "zekko-perf-rt"
  }
}

resource "aws_route_table_association" "zekko_rta" {
  subnet_id      = aws_subnet.zekko_subnet.id
  route_table_id = aws_route_table.zekko_rt.id
}

# Security group
resource "aws_security_group" "zekko_sg" {
  name_prefix = "zekko-perf-"
  vpc_id      = aws_vpc.zekko_perf.id

  ingress {
    from_port   = 26657
    to_port     = 26657
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
    description = "RPC"
  }

  ingress {
    from_port   = 4001
    to_port     = 4001
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/16"]
    description = "P2P"
  }

  ingress {
    from_port   = 9090
    to_port     = 9090
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/16"]
    description = "Metrics"
  }

  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.admin_cidr]
    description = "SSH"
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "zekko-perf-sg"
  }
}

# IAM role for S3 access (genesis/config)
resource "aws_iam_role" "zekko_node" {
  name = "zekko-perf-node-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "ec2.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_instance_profile" "zekko_node" {
  name = "zekko-perf-node-profile"
  role = aws_iam_role.zekko_node.name
}

# Validator instances
resource "aws_instance" "validator" {
  count                  = var.validator_count
  ami                    = var.ami_id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.zekko_subnet.id
  vpc_security_group_ids = [aws_security_group.zekko_sg.id]
  iam_instance_profile   = aws_iam_instance_profile.zekko_node.name
  key_name               = var.key_pair_name

  user_data = templatefile("${path.module}/user-data.sh", {
    validator_index = count.index
    total_validators = var.validator_count
    genesis_hash    = var.genesis_hash
  })

  root_block_device {
    volume_size = 100
    volume_type = "gp3"
  }

  tags = {
    Name = "zekko-perf-validator-${count.index}"
    Role = "validator"
  }
}

# Seed node (bootstrap)
resource "aws_instance" "seed" {
  ami                    = var.ami_id
  instance_type          = var.seed_instance_type
  subnet_id              = aws_subnet.zekko_subnet.id
  vpc_security_group_ids = [aws_security_group.zekko_sg.id]
  iam_instance_profile   = aws_iam_instance_profile.zekko_node.name
  key_name               = var.key_pair_name

  user_data = templatefile("${path.module}/user-data.sh", {
    validator_index  = 0
    total_validators = var.validator_count
    genesis_hash     = var.genesis_hash
    is_seed          = true
  })

  root_block_device {
    volume_size = 100
    volume_type = "gp3"
  }

  tags = {
    Name = "zekko-perf-seed"
    Role = "seed"
  }
}
