package dev.niessen.webbridge

import app.tauri.annotation.InvokeArg

// Arguments of the plugin commands. Field names match the camelCase JSON the
// Rust side (`src/mobile.rs`) sends.

@InvokeArg
class ProfileArg {
    /** `ephemeral` or `persistent`. */
    lateinit var kind: String
    var id: String? = null
}

@InvokeArg
class OpenArgs {
    lateinit var session: String
    lateinit var url: String
    lateinit var profile: ProfileArg
    var userAgent: String? = null
    var allowedHosts: Array<String> = emptyArray()
    var timeoutMs: Long = 30_000
}

@InvokeArg
class EvaluateArgs {
    lateinit var session: String
    lateinit var script: String
    var timeoutMs: Long = 20_000
}

@InvokeArg
class SessionArgs {
    lateinit var session: String
}

@InvokeArg
class CookiesArgs {
    lateinit var session: String
    lateinit var url: String
}

@InvokeArg
class LoginArgs {
    lateinit var url: String
    lateinit var profile: ProfileArg
    lateinit var title: String
    var userAgent: String? = null
    lateinit var cookieUrl: String
    var sessionCookies: Array<String> = emptyArray()
}

@InvokeArg
class ProfileIdArgs {
    lateinit var id: String
}
