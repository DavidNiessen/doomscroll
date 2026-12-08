package dev.niessen.webbridge

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.UUID

/**
 * One hidden page. The WebView is attached to the activity (WebViews that
 * are not attached may stop running timers) but is 1×1 px, transparent and
 * hidden from touch and accessibility, so it is never seen.
 *
 * Scripts answer through a `WebMessageListener` that only the session's
 * origins can reach. All methods must run on the main thread.
 */
@SuppressLint("SetJavaScriptEnabled")
internal class BridgeSession(
    private val activity: Activity,
    val id: String,
    private val args: OpenArgs,
    val profileName: String?,
    /** Called when the page's renderer died and the session is unusable. */
    private val onGone: (String) -> Unit,
) {
    private val hosts = Hosts(args.allowedHosts)
    private val handler = Handler(Looper.getMainLooper())
    private val pending = HashMap<String, (String) -> Unit>()
    // Random per session so pages cannot rely on a fixed global name.
    private val channel = "__wb" + UUID.randomUUID().toString().replace("-", "")
    private var loaded: ((Result<Unit>) -> Unit)? = null
    private var destroyed = false
    val webView: WebView = WebView(activity)

    init {
        Profiles.apply(webView, profileName)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = true
            setSupportMultipleWindows(false)
            args.userAgent?.let { userAgentString = it }
        }
        webView.isFocusable = false
        webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        webView.alpha = 0f
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.isForMainFrame && !hosts.allows(request.url)

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // The renderer crashed or was killed to free memory. Returning
                // true keeps the app alive; this WebView must not be used again.
                android.util.Log.w("WebBridge", "the renderer of bridge session $id is gone")
                onGone(id)
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                if (hosts.allows(url?.let(android.net.Uri::parse))) {
                    loaded?.invoke(Result.success(Unit))
                    loaded = null
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView, dialog: Boolean, gesture: Boolean, result: Message?) = false
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, channel, hosts.originRules()) { _, message, _, isMainFrame, _ ->
                if (isMainFrame) receive(message.data)
            }
        } else {
            webView.destroy()
            throw IllegalStateException("This Android System WebView is too old; update it from the Play Store.")
        }
    }

    /** Loads the page and reports when it finished or timed out. */
    fun load(onLoaded: (Result<Unit>) -> Unit) {
        loaded = onLoaded
        val parent = activity.findViewById<ViewGroup>(android.R.id.content)
        parent.addView(webView, FrameLayout.LayoutParams(1, 1))
        handler.postDelayed({
            loaded?.invoke(Result.failure(IllegalStateException("the page did not finish loading within ${args.timeoutMs} ms")))
            loaded = null
        }, args.timeoutMs)
        webView.loadUrl(args.url)
    }

    /**
     * Evaluates [script] (an expression resolving to a result object) and
     * calls [onResult] with the result JSON, or an error result on timeout.
     */
    fun evaluate(script: String, timeoutMs: Long, onResult: (String) -> Unit) {
        val requestId = UUID.randomUUID().toString()
        pending[requestId] = onResult
        handler.postDelayed({
            pending.remove(requestId)?.invoke(errorResult("the page did not answer within $timeoutMs ms"))
        }, timeoutMs)
        val quotedId = JSONObject.quote(requestId)
        webView.evaluateJavascript(
            "($script).then((result) => window.$channel.postMessage(JSON.stringify({ id: $quotedId, result }))).catch(() => {});",
            null,
        )
    }

    private fun receive(data: String?) {
        val message = try {
            JSONObject(data ?: return)
        } catch (_: org.json.JSONException) {
            return
        }
        val callback = pending.remove(message.optString("id")) ?: return
        callback(message.optJSONObject("result")?.toString() ?: errorResult("the page sent no result"))
    }

    fun destroy() {
        if (destroyed) return
        destroyed = true
        handler.removeCallbacksAndMessages(null)
        loaded?.invoke(Result.failure(IllegalStateException("the bridge session is closed")))
        loaded = null
        val waiting = pending.values.toList()
        pending.clear()
        waiting.forEach { it(errorResult("the bridge session is closed")) }
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
    }

    companion object {
        fun errorResult(message: String): String = JSONObject().put("error", message).toString()
    }
}
