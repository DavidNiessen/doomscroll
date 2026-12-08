package dev.niessen.webbridge

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import app.tauri.plugin.JSArray

/**
 * A full-screen sign-in page. It polls the profile's cookies once a second
 * and finishes as soon as all session cookies are present. Dismissing the
 * dialog cancels.
 */
@SuppressLint("SetJavaScriptEnabled")
internal class LoginDialog(
    private val activity: Activity,
    private val args: LoginArgs,
    private val profileName: String?,
    private val onDone: (JSArray?) -> Unit,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar)
    private val webView = WebView(activity)
    private var finished = false

    fun show() {
        Profiles.apply(webView, profileName)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            // Sign-in popups (e.g. "continue with …") open in this page.
            setSupportMultipleWindows(false)
            args.userAgent?.let { userAgentString = it }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // Keep the app alive; the user can simply try again.
                finish(null)
                return true
            }
        }

        val title = TextView(activity).apply {
            text = args.title
            textSize = 17f
            setPadding(dp(16), 0, dp(16), 0)
        }
        val cancel = Button(activity).apply {
            text = activity.getString(android.R.string.cancel)
            setOnClickListener { dialog.dismiss() }
        }
        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(cancel)
        }
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            fitsSystemWindows = true
            addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)))
            addView(webView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        }
        dialog.setContentView(root)
        dialog.setOnDismissListener { finish(null) }
        dialog.show()
        webView.loadUrl(args.url)
        poll()
    }

    private fun poll() {
        handler.postDelayed({
            if (finished) return@postDelayed
            val cookies = Profiles.cookies(Profiles.cookieManager(profileName), args.cookieUrl)
            if (Profiles.hasSession(cookies, args.sessionCookies)) {
                finish(cookies)
            } else {
                poll()
            }
        }, POLL_MS)
    }

    private fun finish(cookies: JSArray?) {
        if (finished) return
        finished = true
        handler.removeCallbacksAndMessages(null)
        // Persist the new session before another WebView reads the profile.
        Profiles.cookieManager(profileName).flush()
        if (dialog.isShowing) dialog.dismiss()
        webView.destroy()
        onDone(cookies)
    }

    private fun dp(value: Int): Int = (value * activity.resources.displayMetrics.density).toInt()

    private companion object {
        const val POLL_MS = 1_000L
    }
}
