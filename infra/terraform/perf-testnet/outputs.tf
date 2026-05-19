output "validator_ips" {
  description = "Public IPs of validator nodes"
  value       = aws_instance.validator[*].public_ip
}

output "seed_ip" {
  description = "Public IP of seed node"
  value       = aws_instance.seed.public_ip
}

output "rpc_endpoints" {
  description = "RPC endpoints for each validator"
  value = [
    for ip in aws_instance.validator[*].public_ip :
    "http://${ip}:26657"
  ]
}

output "p2p_endpoints" {
  description = "P2P endpoints for each validator"
  value = [
    for ip in aws_instance.validator[*].public_ip :
    "/ip4/${ip}/tcp/4001"
  ]
}

output "monitoring_url" {
  description = "Grafana dashboard URL"
  value       = "http://${aws_instance.seed.public_ip}:3000"
}
