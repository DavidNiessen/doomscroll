//! Commands the bridge pages call. Only desktop uses IPC for answers.

use tauri::{Runtime, State, Webview, command};
use uuid::Uuid;

use crate::WebBridge;
use crate::error::Result;
use crate::models::ScriptResult;

/// Delivers the result of a request evaluated in a bridge page.
#[command]
pub(crate) fn respond<R: Runtime>(
    webview: Webview<R>,
    bridge: State<'_, WebBridge<R>>,
    id: Uuid,
    nonce: String,
    result: ScriptResult,
) -> Result<()> {
    bridge.respond(webview.label(), id, &nonce, result)
}
