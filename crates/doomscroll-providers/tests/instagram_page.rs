//! The script the Instagram provider runs in Instagram's page, run in Node
//! against a stand-in for the page. Skipped where Node is not installed.

mod common;

use common::run_in_page;
use doomscroll_providers::instagram::PREPARE_SCRIPT;
use pretty_assertions::assert_eq;
use serde_json::{Value, json};

/// An Instagram page with these `modules` loaded (name to export). `html`
/// is the page's markup.
fn page(modules: &Value, html: &str) -> String {
    let html = serde_json::to_string(html).unwrap();
    format!(
        r"
        window.location = new URL('https://www.instagram.com/');
        const modules = {modules};
        window.require = (name) => {{
          if (!(name in modules)) throw new Error(`Requiring unknown module ${{name}}`);
          return modules[name];
        }};
        Object.defineProperty(globalThis, 'sessionStorage', {{
          value: {{ getItem: () => null }}, configurable: true,
        }});
        window.document = {{
          cookie: 'csrftoken=csrf; other=1',
          documentElement: {{ innerHTML: {html} }},
        }};
        "
    )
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

const QUERY: &str = "doc_id=222&fb_api_req_friendly_name=PolarisClipsTabDesktopContainerQuery\
                     &variables=%7B%7D";

#[test]
fn adds_the_pages_tokens_to_graphql_queries() {
    let modules = json!({
        "DTSGInitialData": { "token": "AB" },
        "LSD": { "token": "lsd-token" },
        "CurrentUserInitialData": { "USER_ID": "42" },
    });
    let Some(prepared) = prepare(&page(&modules, ""), "/graphql/query", QUERY) else {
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
        Some("PolarisClipsTabDesktopContainerQuery")
    );
    assert_eq!(header(&prepared, "x-csrftoken"), Some("csrf"));
    // The page did not say where it sends its queries: ours stays.
    assert_eq!(prepared["url"], "https://www.instagram.com/graphql/query");
}

#[test]
fn sends_a_query_where_the_page_sends_its_own() {
    // How Instagram sets up the web client of a visitor without an account.
    let modules = json!({
        "LSD": { "token": "lsd-token" },
        "RelayAPIConfigDefaults": {
            "actorID": "0",
            "customHeaders": { "X-IG-App-ID": "1234", "X-IG-D": "www" },
            "graphURI": "/api/graphql/",
            "graphBatchURI": "/api/graphqlbatch/",
        },
    });
    let Some(prepared) = prepare(&page(&modules, ""), "/graphql/query", QUERY) else {
        return;
    };
    assert_eq!(prepared["url"], "https://www.instagram.com/api/graphql/");
    assert_eq!(header(&prepared, "x-ig-app-id"), Some("1234"));
    assert_eq!(header(&prepared, "x-ig-d"), Some("www"));
    assert_eq!(get(&form(&prepared), "lsd"), Some("lsd-token"));

    // Never to another site, whatever the page says.
    let elsewhere = json!({ "RelayAPIConfigDefaults": { "graphURI": "//example.com/graphql" } });
    let prepared = prepare(&page(&elsewhere, ""), "/graphql/query", QUERY).unwrap();
    assert_eq!(prepared["url"], "https://www.instagram.com/graphql/query");
}

#[test]
fn reads_the_tokens_from_the_markup_without_modules() {
    let html = r#"<script>["DTSGInitialData",[],{"token":"from-html"},258],["LSD",[],{"token":"lsd-html"},323],["CurrentUserInitialData",[],{"ACCOUNT_ID":"7","USER_ID":"7"},270]</script>"#;
    let Some(prepared) = prepare(&page(&json!({}), html), "/graphql/query", QUERY) else {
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
        &page(&modules, ""),
        "/api/v1/clips/user/",
        "target_user_id=1",
    ) else {
        return;
    };
    assert_eq!(prepared["body"], "target_user_id=1");
    assert_eq!(header(&prepared, "x-fb-lsd"), None);
    assert_eq!(
        prepared["url"],
        "https://www.instagram.com/api/v1/clips/user/"
    );
}
