//! The scripts the Instagram provider runs in Instagram's page, run in Node
//! against a stand-in for the page. Skipped where Node is not installed.

mod common;

use common::run_in_page;
use doomscroll_providers::instagram::{DISCOVER_SCRIPT, PREPARE_SCRIPT};
use pretty_assertions::assert_eq;
use serde_json::{Value, json};

/// An Instagram page with these `modules` loaded (name to export), these
/// script bundles in the page and these other answers for `fetch` (URL to
/// text). `html` is the page's markup.
fn page(modules: &Value, scripts: &[&str], answers: &Value, html: &str) -> String {
    let scripts = serde_json::to_string(scripts).unwrap();
    let html = serde_json::to_string(html).unwrap();
    format!(
        r"
        window.location = new URL('https://www.instagram.com/');
        const modules = {modules};
        window.require = (name) => {{
          if (!(name in modules)) throw new Error(`Requiring unknown module ${{name}}`);
          return modules[name];
        }};
        const answers = {answers};
        window.fetched = [];
        window.fetch = async (url) => {{
          const href = new URL(url, window.location.origin).href;
          window.fetched.push(href);
          const text = answers[href];
          return {{ ok: text !== undefined, text: async () => text ?? '' }};
        }};
        window.performance = {{ getEntriesByType: () => [] }};
        Object.defineProperty(globalThis, 'sessionStorage', {{
          value: {{ getItem: () => null }}, configurable: true,
        }});
        window.document = {{
          cookie: 'csrftoken=csrf; other=1',
          scripts: {scripts}.map((src) => ({{ src }})),
          documentElement: {{ innerHTML: {html} }},
        }};
        "
    )
}

fn discover(page_setup: &str) -> Option<Value> {
    run_in_page(page_setup, &format!("({DISCOVER_SCRIPT})()"))
}

const BUNDLE: &str = "https://static.cdninstagram.com/rsrc.php/v4/clips.js";

/// A minified bundle the way Instagram ships one: the query's number in
/// one module, its variables declared before its definition in another.
const BUNDLE_TEXT: &str = r#"__d("PolarisClipsTabDesktopContainerQuery_instagramRelayOperation",[],(function(a,b,c,d,e,f){e.exports="111"}),null);
__d("PolarisClipsTabDesktopPaginationQuery_instagramRelayOperation",[],(function(a,b,c,d,e,f){e.exports="222"}),null);
__d("PolarisClipsTabDesktopPaginationQuery.graphql",["PolarisClipsTabDesktopPaginationQuery_instagramRelayOperation"],(function(a,b,c,d,e,f){"use strict";var g=function(){var a={defaultValue:null,kind:"LocalArgument",name:"after"},b={defaultValue:null,kind:"LocalArgument",name:"data"},c={defaultValue:null,kind:"LocalArgument",name:"first"};return{fragment:{argumentDefinitions:[a,b,c]},operation:{argumentDefinitions:[a,b,c]}}}();e.exports=g}),null);
__d("SomethingElse.graphql",[],(function(a,b,c,d,e,f){var a={defaultValue:null,kind:"LocalArgument",name:"unrelated"}}),null);"#;

#[test]
fn takes_the_query_from_the_loaded_modules() {
    let modules = json!({
        "PolarisClipsTabDesktopContainerQuery_instagramRelayOperation": "111",
        "PolarisClipsTabDesktopPaginationQuery_instagramRelayOperation": "222",
        "PolarisClipsTabDesktopPaginationQuery.graphql": {
            "params": { "id": "222" },
            "fragment": { "argumentDefinitions": [{ "name": "after" }, { "name": "first" }] },
        },
    });
    let Some(found) = discover(&page(&modules, &[], &json!({}), "")) else {
        return;
    };
    // The pagination query, which can ask for further pages, comes first.
    assert_eq!(found["docId"], "222");
    assert_eq!(found["name"], "PolarisClipsTabDesktopPaginationQuery");
    assert_eq!(found["arguments"], json!(["after", "first"]));
    assert_eq!(found["found"], "modules");
}

#[test]
fn reads_the_query_from_a_module_description_alone() {
    let modules = json!({
        "PolarisClipsTabDesktopPaginationQuery.graphql": { "params": { "id": "333" } },
    });
    let Some(found) = discover(&page(&modules, &[], &json!({}), "")) else {
        return;
    };
    assert_eq!(found["docId"], "333");
    assert_eq!(found["arguments"], json!([]));
}

#[test]
fn finds_the_query_in_the_pages_bundles() {
    let answers = json!({ BUNDLE: BUNDLE_TEXT });
    let Some(found) = discover(&page(&json!({}), &[BUNDLE], &answers, "")) else {
        return;
    };
    assert_eq!(found["docId"], "222");
    assert_eq!(found["name"], "PolarisClipsTabDesktopPaginationQuery");
    // Only this query's variables, not the next module's.
    assert_eq!(found["arguments"], json!(["after", "data", "first"]));
    assert_eq!(found["found"], "bundles");
    assert_eq!(found["tried"]["bundles"], 1);
}

#[test]
fn looks_at_the_reels_page_last() {
    // The page itself has only a bundle without the query.
    let other = "https://static.cdninstagram.com/rsrc.php/v4/other.js";
    let reels = format!(r#"<html><script src="{BUNDLE}" async></script></html>"#);
    let answers = json!({
        other: r#"__d("Nothing",[],function(){});"#,
        "https://www.instagram.com/reels/": reels,
        BUNDLE: BUNDLE_TEXT,
    });
    let Some(found) = discover(&page(&json!({}), &[other], &answers, "")) else {
        return;
    };
    assert_eq!(found["docId"], "222");
    assert_eq!(found["found"], "reelsPage");
    assert_eq!(found["tried"]["reelsPage"], true);
    assert_eq!(found["tried"]["bundles"], 2);
}

#[test]
fn says_what_it_looked_at_when_nothing_is_there() {
    let Some(found) = discover(&page(&json!({}), &[], &json!({}), "")) else {
        return;
    };
    assert_eq!(found["docId"], Value::Null);
    assert_eq!(found["found"], Value::Null);
    assert_eq!(
        found["tried"]["modules"].as_array().map(Vec::len),
        Some(4),
        "{found}"
    );
    assert_eq!(found["tried"]["candidates"], json!([]));
}

/// What `prepare` makes of a POST to `path` with the form `body`.
fn prepare(page_setup: &str, path: &str, body: &str) -> Option<Value> {
    let request = json!({
        "url": format!("https://www.instagram.com{path}"),
        "method": "POST",
        "headers": [["content-type", "application/x-www-form-urlencoded"]],
        "body": body,
        "transport": "fetch",
    });
    run_in_page(page_setup, &format!("({PREPARE_SCRIPT})({request})"))
}

fn form(prepared: &Value) -> Vec<(String, String)> {
    url::form_urlencoded::parse(prepared["body"].as_str().unwrap().as_bytes())
        .into_owned()
        .collect()
}

fn get<'a>(form: &'a [(String, String)], key: &str) -> Option<&'a str> {
    form.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

fn header<'a>(prepared: &'a Value, name: &str) -> Option<&'a str> {
    prepared["headers"]
        .as_array()?
        .iter()
        .find(|pair| pair[0] == name)
        .and_then(|pair| pair[1].as_str())
}

const QUERY: &str = "doc_id=222&fb_api_req_friendly_name=PolarisClipsTabDesktopPaginationQuery\
                     &variables=%7B%7D";

#[test]
fn adds_the_pages_tokens_to_graphql_queries() {
    let modules = json!({
        "DTSGInitialData": { "token": "AB" },
        "LSD": { "token": "lsd-token" },
        "CurrentUserInitialData": { "USER_ID": "42" },
    });
    let Some(prepared) = prepare(
        &page(&modules, &[], &json!({}), ""),
        "/graphql/query",
        QUERY,
    ) else {
        return;
    };
    let form = form(&prepared);
    // What we sent stays.
    assert_eq!(get(&form, "doc_id"), Some("222"));
    assert_eq!(get(&form, "variables"), Some("{}"));
    // The page's tokens and the fields its client adds.
    assert_eq!(get(&form, "fb_dtsg"), Some("AB"));
    assert_eq!(get(&form, "lsd"), Some("lsd-token"));
    assert_eq!(get(&form, "av"), Some("42"));
    assert_eq!(get(&form, "__user"), Some("42"));
    // "2" and the sum of the token's char codes ('A' 65 + 'B' 66).
    assert_eq!(get(&form, "jazoest"), Some("2131"));
    assert_eq!(get(&form, "fb_api_caller_class"), Some("RelayModern"));
    assert_eq!(get(&form, "server_timestamps"), Some("true"));
    assert_eq!(header(&prepared, "x-fb-lsd"), Some("lsd-token"));
    assert_eq!(
        header(&prepared, "x-fb-friendly-name"),
        Some("PolarisClipsTabDesktopPaginationQuery")
    );
    assert_eq!(header(&prepared, "x-csrftoken"), Some("csrf"));
}

#[test]
fn reads_the_tokens_from_the_markup_without_modules() {
    let html = r#"<script>["DTSGInitialData",[],{"token":"from-html"},258],["LSD",[],{"token":"lsd-html"},323],["CurrentUserInitialData",[],{"ACCOUNT_ID":"7","USER_ID":"7"},270]</script>"#;
    let Some(prepared) = prepare(
        &page(&json!({}), &[], &json!({}), html),
        "/graphql/query",
        QUERY,
    ) else {
        return;
    };
    let form = form(&prepared);
    assert_eq!(get(&form, "fb_dtsg"), Some("from-html"));
    assert_eq!(get(&form, "lsd"), Some("lsd-html"));
    assert_eq!(get(&form, "av"), Some("7"));
}

#[test]
fn leaves_other_requests_alone() {
    let modules = json!({ "DTSGInitialData": { "token": "AB" } });
    let Some(prepared) = prepare(
        &page(&modules, &[], &json!({}), ""),
        "/api/v1/clips/user/",
        "target_user_id=1",
    ) else {
        return;
    };
    assert_eq!(prepared["body"], "target_user_id=1");
    assert_eq!(header(&prepared, "x-fb-lsd"), None);
}
