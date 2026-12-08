import Foundation

// Arguments of the plugin commands. Property names match the camelCase JSON
// the Rust side (`src/mobile.rs`) sends.

struct ProfileArg: Decodable {
    /// `ephemeral` or `persistent`.
    let kind: String
    let id: String?
}

struct OpenArgs: Decodable {
    let session: String
    let url: String
    let profile: ProfileArg
    let userAgent: String?
    let allowedHosts: [String]
    let timeoutMs: Double
}

struct EvaluateArgs: Decodable {
    let session: String
    let script: String
    let timeoutMs: Double
}

struct SessionArgs: Decodable {
    let session: String
}

struct CookiesArgs: Decodable {
    let session: String
    let url: String
}

struct LoginArgs: Decodable {
    let url: String
    let profile: ProfileArg
    let title: String
    let userAgent: String?
    let cookieUrl: String
    let sessionCookies: [String]
}

struct ProfileIdArgs: Decodable {
    let id: String
}
