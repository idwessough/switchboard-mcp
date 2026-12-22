mod host;
mod install;
mod ipc;
use anyhow::{Context, Result, bail};
use ipc::{Profile, platform};
use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ListToolsResult,
        PaginatedRequestParams, ServerCapabilities, ServerConfig,
    },
    service::RequestContext,
};
use serde_json::{Value, json};
use std::time::Duration;
use tokio::time::timeout;

const ORIGIN: &str = "chrome-extension://hdllbfiiobhnfpicaopghimoapihekjk/";
const OFFLINE: &str =
    "Switchboard unavailable. Open the paired Chrome profile and enable the bridge.";

impl Profile {
    async fn request(&self, message: Value) -> Result<Value> {
        timeout(Duration::from_secs(12), async {
            let mut socket = platform::connect(&self.endpoint).await?;
            self.authenticate(&mut socket, false).await?;
            ipc::write(&mut socket, &message).await?;
            ipc::read(&mut socket).await
        })
        .await?
    }
}

impl ServerHandler for Profile {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let reply = self
            .request(json!({"op":"list"}))
            .await
            .map_err(|_| ErrorData::internal_error(OFFLINE, None))?;
        let tools = serde_json::from_value(reply["tools"].clone())
            .map_err(|_| ErrorData::internal_error("Invalid extension catalog", None))?;
        Ok(ListToolsResult::with_all_items(tools))
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let op =
            json!({"op":"call","name":request.name,"input":request.arguments.unwrap_or_default()});
        let response = tokio::select! {
            _ = context.ct.cancelled() => return Ok(CallToolResult::error(vec![ContentBlock::text("Cancelled")]).into()),
            result = self.request(op) => result
        };
        let result = match response {
            Ok(reply) if reply["result"].is_object() => {
                CallToolResult::structured(reply["result"].clone())
            }
            Ok(_) => CallToolResult::error(vec![ContentBlock::text(
                "Tool unavailable or input invalid. Check the extension and the tool arguments.",
            )]),
            Err(_) => CallToolResult::error(vec![ContentBlock::text(OFFLINE)]),
        };
        Ok(result.into())
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    match std::env::args().nth(1).as_deref() {
        Some(ORIGIN) => host::run().await,
        Some("install") => install::register(false),
        Some("uninstall") => install::register(true),
        Some("mcp") => {
            let profile = Profile::from_hex(
                &std::env::var("SWITCHBOARD_KEY")
                    .context("Pair via the Switchboard popup first")?,
            )?;
            let server = profile.serve(rmcp::transport::stdio()).await?;
            server.waiting().await?;
            Ok(())
        }
        _ => bail!("Use switchboard mcp or launch the native host through Chrome"),
    }
}
