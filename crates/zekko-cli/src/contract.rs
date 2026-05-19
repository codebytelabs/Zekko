//! CLI commands for contract interaction.

use anyhow::Result;
use clap::Subcommand;
use zekko_types::{Address, Hash, Amount};
use zekko_rpc::Client;
use serde_json::json;

#[derive(Subcommand, Debug)]
pub enum ContractCommand {
    /// Deploy a new contract
    Deploy {
        /// Path to contract bytecode file
        #[arg(long)]
        bytecode: String,
        /// Constructor arguments (JSON array)
        #[arg(long)]
        args: Option<String>,
    },
    /// Call a contract method
    Call {
        /// Contract address
        #[arg(long)]
        address: String,
        /// Method selector (hex)
        #[arg(long)]
        selector: String,
        /// Method arguments (JSON array)
        #[arg(long)]
        args: Option<String>,
        /// Value to send (in ZKO)
        #[arg(long, default_value = "0")]
        value: u64,
    },
    /// Query contract state
    State {
        /// Contract address
        #[arg(long)]
        address: String,
        /// Storage key (hex)
        #[arg(long)]
        key: String,
    },
}

pub async fn handle_contract_command(
    rpc_url: &str,
    cmd: ContractCommand,
) -> Result<()> {
    let client = Client::new(rpc_url)?;

    match cmd {
        ContractCommand::Deploy { bytecode, args } => {
            deploy_contract(&client, &bytecode, args).await
        }
        ContractCommand::Call { address, selector, args, value } => {
            call_contract(&client, &address, &selector, args, value).await
        }
        ContractCommand::State { address, key } => {
            query_contract_state(&client, &address, &key).await
        }
    }
}

async fn deploy_contract(
    client: &Client,
    bytecode_path: &str,
    args: Option<String>,
) -> Result<()> {
    // Read bytecode from file
    let bytecode = std::fs::read(bytecode_path)?;
    
    // Parse constructor arguments
    let constructor_args: Vec<serde_json::Value> = args
        .as_ref()
        .map(|a| serde_json::from_str(a))
        .transpose()?
        .unwrap_or_default();

    println!("Deploying contract...");
    println!("Bytecode size: {} bytes", bytecode.len());
    println!("Constructor args: {}", serde_json::to_string(&constructor_args)?);

    // TODO: Implement actual RPC call to deploy contract
    // let tx_hash = client.deploy_contract(bytecode, constructor_args).await?;
    println!("Contract deployment not yet implemented in RPC");
    
    Ok(())
}

async fn call_contract(
    client: &Client,
    address: &str,
    selector: &str,
    args: Option<String>,
    value: u64,
) -> Result<()> {
    let contract_addr: Address = address.parse()?;
    let method_selector = hex::decode(selector)?;
    
    let call_args: Vec<serde_json::Value> = args
        .as_ref()
        .map(|a| serde_json::from_str(a))
        .transpose()?
        .unwrap_or_default();

    println!("Calling contract method...");
    println!("Contract: {}", address);
    println!("Selector: {}", selector);
    println!("Args: {}", serde_json::to_string(&call_args)?);
    println!("Value: {} ZKO", value);

    // TODO: Implement actual RPC call to execute contract
    // let result = client.call_contract(contract_addr, method_selector, call_args, value).await?;
    println!("Contract call not yet implemented in RPC");
    
    Ok(())
}

async fn query_contract_state(
    client: &Client,
    address: &str,
    key: &str,
) -> Result<()> {
    let contract_addr: Address = address.parse()?;
    let storage_key = hex::decode(key)?;

    println!("Querying contract state...");
    println!("Contract: {}", address);
    println!("Storage key: {}", key);

    // TODO: Implement actual RPC call to query state
    // let value = client.get_contract_state(contract_addr, storage_key).await?;
    println!("Contract state query not yet implemented in RPC");
    
    Ok(())
}
