variable "aws_region" {
  description = "AWS region for deployment"
  type        = string
  default     = "us-east-1"
}

variable "instance_type" {
  description = "EC2 instance type for validators"
  type        = string
  default     = "c6i.4xlarge"
}

variable "seed_instance_type" {
  description = "EC2 instance type for seed node"
  type        = string
  default     = "c6i.2xlarge"
}

variable "validator_count" {
  description = "Number of validator nodes"
  type        = number
  default     = 16
}

variable "ami_id" {
  description = "AMI ID for Ubuntu 22.04 LTS"
  type        = string
  default     = "ami-0c7217cdde317cfec" # Ubuntu 22.04 LTS in us-east-1
}

variable "key_pair_name" {
  description = "Name of AWS key pair for SSH access"
  type        = string
}

variable "admin_cidr" {
  description = "CIDR block for admin SSH access"
  type        = string
  default     = "0.0.0.0/0"
}

variable "genesis_hash" {
  description = "Genesis block hash for network identification"
  type        = string
}
