//! Builds the JavaScript that runs a request inside the bridge page.

use crate::models::FetchRequest;

/// Source of the in-page fetch function (see `fetch.js`).
const FETCH_FUNCTION: &str = include_str!("fetch.js");

/// An expression resolving to the webview's real user agent.
pub const USER_AGENT: &str = "Promise.resolve({ ok: navigator.userAgent })";

/// A JavaScript expression that calls `function` (the source of one
/// function without arguments, possibly async) and evaluates to a `Promise`
/// of the [`ScriptResult`](crate::models::ScriptResult) JSON for what it
/// returns or throws. Like [`invocation`], it is inlined and not subject to
/// the page's CSP.
pub fn call(function: &str) -> String {
    format!(
        "(async () => {{ try {{ return {{ ok: (await (\n{function}\n)()) ?? null }}; }} catch (error) {{ return {{ error: String(error?.message ?? error) }}; }} }})()"
    )
}

/// A JavaScript expression that evaluates to a `Promise` of the
/// [`ScriptResult`](crate::models::ScriptResult) JSON for `request`.
///
/// `prepare` is the source of a function that may rewrite the request
/// first (see the crate docs). Both sources are inlined, so they are
/// evaluated by the native webview API and not subject to the page's CSP.
pub fn invocation(request: &FetchRequest, prepare: Option<&str>) -> String {
    let request = serde_json::to_string(request).expect("requests serialize to JSON");
    // Newlines keep a trailing line comment in either source from swallowing
    // the closing parenthesis.
    let prepare = prepare.map_or_else(|| "null".to_owned(), |source| format!("(\n{source}\n)"));
    format!("(\n{FETCH_FUNCTION}\n)({request}, {prepare})")
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;
    use crate::models::{FetchResponse, ScriptResult};

    /// Evaluates `expression` with Node, stubbing `window.fetch`. Returns
    /// `None` where Node is not installed.
    fn run_in_node(expression: &str) -> Option<ScriptResult> {
        let program = format!(
            r#"
            globalThis.window = {{
              fetch: async (url, init) => ({{
                status: 201,
                url,
                headers: new Map([["content-type", "application/json"]]),
                text: async () => JSON.stringify({{ init, url }}),
              }}),
            }};
            ({expression}).then((result) => process.stdout.write(JSON.stringify(result)));
            "#
        );
        let output = Command::new("node").arg("-e").arg(program).output().ok()?;
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        Some(serde_json::from_slice(&output.stdout).expect("valid result JSON"))
    }

    fn request() -> FetchRequest {
        FetchRequest {
            url: "https://example.com/api?q=\"quoted\"\u{2028}".into(),
            method: "POST".into(),
            headers: vec![("x-test".into(), "1".into())],
            body: Some("{\"a\":1}".into()),
            transport: crate::models::Transport::Fetch,
        }
    }

    #[test]
    fn runs_the_request_with_credentials() {
        let Some(result) = run_in_node(&invocation(&request(), None)) else {
            return;
        };
        let response: FetchResponse = result.into_result().expect("a response");
        assert_eq!(response.status, 201);
        assert_eq!(
            response.headers,
            [("content-type".into(), "application/json".into())]
        );
        let echoed: serde_json::Value = serde_json::from_str(&response.body).unwrap();
        assert_eq!(echoed["url"], request().url);
        assert_eq!(echoed["init"]["method"], "POST");
        assert_eq!(echoed["init"]["credentials"], "include");
        assert_eq!(echoed["init"]["headers"][0][0], "x-test");
        assert_eq!(echoed["init"]["body"], "{\"a\":1}");
    }

    #[test]
    fn sends_xhr_requests_with_credentials() {
        // A stand-in XMLHttpRequest that echoes what it was asked to do.
        let stub = r"
            globalThis.XMLHttpRequest = class {
              open(method, url) { this.method = method; this.url = url; this.headers = []; }
              setRequestHeader(name, value) { this.headers.push([name, value]); }
              getAllResponseHeaders() { return 'Content-Type: application/json\r\nX-Test: 1\r\n'; }
              send(body) {
                this.status = 200;
                this.responseURL = this.url + '&signed=1';
                this.responseText = JSON.stringify({
                  method: this.method, headers: this.headers, body, credentials: this.withCredentials,
                });
                setTimeout(() => this.onload());
              }
            }
        ";
        let mut xhr = request();
        xhr.transport = crate::models::Transport::Xhr;
        let Some(result) = run_in_node(&format!("({stub}, {})", invocation(&xhr, None))) else {
            return;
        };
        let response: FetchResponse = result.into_result().expect("a response");
        assert_eq!(response.status, 200);
        assert!(response.url.ends_with("&signed=1"), "{}", response.url);
        assert_eq!(
            response.headers,
            [
                ("content-type".into(), "application/json".into()),
                ("x-test".into(), "1".into())
            ]
        );
        let echoed: serde_json::Value = serde_json::from_str(&response.body).unwrap();
        assert_eq!(echoed["method"], "POST");
        assert_eq!(echoed["credentials"], true);
        assert_eq!(echoed["headers"][0], serde_json::json!(["x-test", "1"]));
        assert_eq!(echoed["body"], "{\"a\":1}");
    }

    #[test]
    fn applies_the_prepare_function() {
        let prepare = "// adds a header\nasync function prepare(req) {\n  return { ...req, url: req.url + '&signed=1' };\n} // trailing";
        let Some(result) = run_in_node(&invocation(&request(), Some(prepare))) else {
            return;
        };
        let response: FetchResponse = result.into_result().expect("a response");
        assert!(response.url.ends_with("&signed=1"), "{}", response.url);
    }

    #[test]
    fn reads_the_user_agent() {
        let expression = format!(
            "(Object.defineProperty(globalThis, 'navigator', {{ value: {{ userAgent: 'agent' }} }}), {USER_AGENT})"
        );
        if let Some(result) = run_in_node(&expression) {
            assert_eq!(result.into_result::<String>().unwrap(), "agent");
        }
    }

    #[test]
    fn calls_a_function_and_returns_its_value() {
        let function = "// checks the page\nasync () => ({ found: 1 + 1 }) // trailing";
        if let Some(result) = run_in_node(&call(function)) {
            assert_eq!(
                result.into_result::<serde_json::Value>().unwrap(),
                serde_json::json!({ "found": 2 })
            );
        }
        if let Some(result) = run_in_node(&call("function nothing() {}")) {
            assert_eq!(result, ScriptResult::Ok(serde_json::Value::Null));
        }
        if let Some(result) = run_in_node(&call("() => { throw new Error('nope'); }")) {
            assert_eq!(result, ScriptResult::Error("nope".into()));
        }
    }

    #[test]
    fn reports_errors_as_results() {
        let prepare = "(req) => { throw new Error('boom'); }";
        if let Some(result) = run_in_node(&invocation(&request(), Some(prepare))) {
            assert_eq!(result, ScriptResult::Prepare("boom".into()));
        }
        // A failing request is not a failing preparation.
        let unreachable = "(req) => ({ ...req, url: 'unreachable' })";
        let program = invocation(&request(), Some(unreachable)).replacen(
            "await window.fetch(",
            "await (async () => { throw new Error('offline'); })(",
            1,
        );
        if let Some(result) = run_in_node(&program) {
            assert_eq!(result, ScriptResult::Error("offline".into()));
        }
    }
}
