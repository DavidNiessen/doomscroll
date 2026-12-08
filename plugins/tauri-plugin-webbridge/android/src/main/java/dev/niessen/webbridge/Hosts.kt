package dev.niessen.webbridge

import android.net.Uri

/** Host checks shared by sessions; mirrors `host_allowed` in Rust. */
internal class Hosts(hosts: Array<String>) {
    private val domains = hosts.map { it.trimStart('.').lowercase() }

    fun allows(uri: Uri?): Boolean {
        if (uri == null) return false
        when (uri.scheme) {
            "about", "blob", "data" -> return true
            "https" -> {}
            else -> return false
        }
        val host = uri.host?.trimEnd('.')?.lowercase() ?: return false
        return domains.any { host == it || host.endsWith(".$it") }
    }

    /** Origin rules for `addWebMessageListener`. */
    fun originRules(): Set<String> =
        domains.flatMap { listOf("https://$it", "https://*.$it") }.toSet()
}
