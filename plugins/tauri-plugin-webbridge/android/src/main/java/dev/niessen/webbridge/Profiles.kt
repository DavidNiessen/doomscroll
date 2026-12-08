package dev.niessen.webbridge

import android.webkit.CookieManager
import android.webkit.WebView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject

/**
 * Maps the plugin's profiles onto WebView profiles.
 *
 * Isolated profiles need a WebView with multi-profile support. Without it,
 * every profile falls back to the app's default profile, so accounts of
 * the same provider share cookies; the docs state this limitation.
 */
internal object Profiles {
    private const val PREFIX = "webbridge-"

    // Each use of the profile APIs checks the feature itself (rather than
    // through a helper) so Android lint can verify the guard.
    private val isolated: Boolean
        get() = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)

    /**
     * The WebView profile name for [profile]. Ephemeral profiles get a name
     * of their own ([owner] is the session or window using it) and are
     * deleted when that owner closes.
     */
    fun nameFor(profile: ProfileArg, owner: String): String? {
        if (!isolated) return null
        return when (profile.kind) {
            "persistent" -> PREFIX + requireNotNull(profile.id) { "persistent profile without id" }
            else -> "$PREFIX$owner-ephemeral"
        }
    }

    /** Must run right after the WebView is created, before anything else. */
    fun apply(webView: WebView, name: String?) {
        if (name == null || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return
        ProfileStore.getInstance().getOrCreateProfile(name)
        WebViewCompat.setProfile(webView, name)
    }

    fun cookieManager(name: String?): CookieManager {
        if (name != null && WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            ProfileStore.getInstance().getProfile(name)?.let { return it.cookieManager }
        }
        return CookieManager.getInstance()
    }

    /** Deletes a profile that no WebView uses any more. */
    fun delete(name: String?) {
        if (name != null && WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            try {
                ProfileStore.getInstance().deleteProfile(name)
            } catch (error: IllegalStateException) {
                // Still in use by a WebView that is being torn down; its data
                // is removed the next time the profile is cleared.
                android.util.Log.w("WebBridge", "profile $name is still in use", error)
            }
        } else {
            // Without isolated profiles the bridge shares the default
            // profile; cookies are all the app's own UI does not use.
            CookieManager.getInstance().removeAllCookies(null)
        }
    }

    fun persistentName(id: String): String? = if (isolated) PREFIX + id else null

    /** Cookies for [url] as the JSON array the Rust side expects. */
    fun cookies(manager: CookieManager, url: String): JSArray {
        val cookies = JSArray()
        val header = manager.getCookie(url) ?: return cookies
        // CookieManager only exposes the `Cookie` header, so attributes such
        // as the domain or expiry are unknown and left out.
        for (pair in header.split(';')) {
            val separator = pair.indexOf('=')
            if (separator <= 0) continue
            cookies.put(
                JSObject()
                    .put("name", pair.substring(0, separator).trim())
                    .put("value", pair.substring(separator + 1).trim()),
            )
        }
        return cookies
    }

    fun hasSession(cookies: JSArray, required: Array<String>): Boolean {
        if (required.isEmpty()) return false
        val present = (0 until cookies.length())
            .map { cookies.getJSONObject(it) }
            .filter { it.optString("value").isNotEmpty() }
            .map { it.getString("name") }
            .toSet()
        return required.all { it in present }
    }
}
