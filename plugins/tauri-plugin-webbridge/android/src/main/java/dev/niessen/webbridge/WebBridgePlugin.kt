package dev.niessen.webbridge

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/**
 * Android side of tauri-plugin-webbridge (see the crate docs). The Rust
 * side (`src/mobile.rs`) calls these commands; pages never do.
 */
@TauriPlugin
class WebBridgePlugin(private val activity: Activity) : Plugin(activity) {
    private val sessions = HashMap<String, BridgeSession>()

    @Command
    fun open(invoke: Invoke) {
        val args = invoke.parseArgs(OpenArgs::class.java)
        activity.runOnUiThread {
            try {
                val session = BridgeSession(
                    activity,
                    args.session,
                    args,
                    Profiles.nameFor(args.profile, args.session),
                    onGone = ::closeSession,
                )
                sessions[args.session] = session
                session.load { result ->
                    result.fold(
                        onSuccess = { invoke.resolve() },
                        onFailure = { error ->
                            closeSession(args.session)
                            invoke.reject(error.message)
                        },
                    )
                }
            } catch (error: Exception) {
                closeSession(args.session)
                invoke.reject(error.message, error)
            }
        }
    }

    @Command
    fun evaluate(invoke: Invoke) {
        val args = invoke.parseArgs(EvaluateArgs::class.java)
        activity.runOnUiThread {
            val session = sessions[args.session]
            if (session == null) {
                invoke.resolve(JSObject(BridgeSession.errorResult("the bridge session is closed")))
                return@runOnUiThread
            }
            session.evaluate(args.script, args.timeoutMs) { result -> invoke.resolve(JSObject(result)) }
        }
    }

    @Command
    fun cookies(invoke: Invoke) {
        val args = invoke.parseArgs(CookiesArgs::class.java)
        activity.runOnUiThread {
            val session = sessions[args.session]
            if (session == null) {
                invoke.reject("the bridge session is closed")
                return@runOnUiThread
            }
            val cookies = Profiles.cookies(Profiles.cookieManager(session.profileName), args.url)
            invoke.resolve(JSObject().put("cookies", cookies))
        }
    }

    @Command
    fun close(invoke: Invoke) {
        val args = invoke.parseArgs(SessionArgs::class.java)
        activity.runOnUiThread {
            closeSession(args.session)
            invoke.resolve()
        }
    }

    @Command
    fun login(invoke: Invoke) {
        val args = invoke.parseArgs(LoginArgs::class.java)
        val id = args.profile.id
        if (args.profile.kind != "persistent" || id == null) {
            invoke.reject("sign-in needs a persistent profile")
            return
        }
        activity.runOnUiThread {
            LoginDialog(activity, args, Profiles.persistentName(id)) { cookies ->
                val result = if (cookies == null) {
                    JSObject().put("outcome", "cancelled")
                } else {
                    JSObject().put("outcome", "signedIn").put("cookies", cookies)
                }
                invoke.resolve(result)
            }.show()
        }
    }

    @Command
    fun clearProfile(invoke: Invoke) {
        val args = invoke.parseArgs(ProfileIdArgs::class.java)
        activity.runOnUiThread {
            val name = Profiles.persistentName(args.id)
            sessions.values
                .filter { name != null && it.profileName == name }
                .map { it.id }
                .forEach(::closeSession)
            Profiles.delete(name)
            invoke.resolve()
        }
    }

    override fun onDestroy() {
        sessions.keys.toList().forEach(::closeSession)
    }

    /** Must run on the main thread. */
    private fun closeSession(id: String) {
        val session = sessions.remove(id) ?: return
        session.destroy()
        // Ephemeral profiles belong to their session alone.
        if (session.profileName?.endsWith("-ephemeral") == true) Profiles.delete(session.profileName)
    }
}
