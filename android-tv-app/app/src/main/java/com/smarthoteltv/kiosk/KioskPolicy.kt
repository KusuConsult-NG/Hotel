package com.smarthoteltv.kiosk

import java.net.URI

/**
 * Security and input rules of the kiosk shell, kept free of Android classes so they run
 * as plain JVM unit tests (src/test) on any machine and in CI (AUD-041).
 */
object KioskPolicy {
    // android.view.KeyEvent constants (stable platform values).
    const val KEYCODE_BACK = 4
    const val KEYCODE_DPAD_UP = 19
    const val KEYCODE_DPAD_DOWN = 20
    const val KEYCODE_DPAD_LEFT = 21
    const val KEYCODE_DPAD_RIGHT = 22
    const val KEYCODE_DPAD_CENTER = 23
    const val KEYCODE_ENTER = 66

    /** Streaming apps whose data (the guest's logins) is cleared at checkout on a device-owner box. */
    val STREAMING_APP_PACKAGES: List<String> = listOf(
        "com.netflix.ninja", // Netflix (Android TV)
        "com.google.android.youtube.tv", // YouTube (Android TV)
        "com.amazon.amazonvideo.livingroom", // Prime Video (Android TV)
    )

    private val packageNamePattern = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$")

    /** scheme://host[:port], lower-case; null for anything that is not an absolute http(s) URL. */
    fun originOf(url: String?): String? {
        if (url.isNullOrBlank()) return null
        val uri = try {
            URI(url.trim())
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase() ?: return null
        if (uri.rawUserInfo != null) return null // http://server@evil.example tricks
        val port = when {
            uri.port == -1 -> ""
            scheme == "https" && uri.port == 443 -> ""
            scheme == "http" && uri.port == 80 -> ""
            else -> ":${uri.port}"
        }
        return "$scheme://$host$port"
    }

    /** True only when `url` is on exactly the configured server's origin. */
    fun isTrusted(url: String?, serverUrl: String): Boolean {
        val server = originOf(serverUrl) ?: return false
        return originOf(url) == server
    }

    /** The page that should be stored for reboot: a /tv/<room> page on the configured server. */
    fun isPairedTvPage(url: String?, serverUrl: String): Boolean {
        if (!isTrusted(url, serverUrl)) return false
        val path = try {
            URI(url!!.trim()).path ?: ""
        } catch (_: Exception) {
            return false
        }
        return Regex("^/tv/[^/]+/?$").matches(path)
    }

    /** Where the kiosk starts: the saved TV page if it is still on this server, else pairing. */
    fun startUrl(savedUrl: String?, serverUrl: String): String =
        savedUrl?.takeIf { isPairedTvPage(it, serverUrl) } ?: "${serverUrl.trimEnd('/')}/pair?platform=smart-tv"

    fun isValidPackageName(name: String?): Boolean = name != null && name.length <= 255 && packageNamePattern.matches(name)

    /** The browser key the web TV app listens for, for a remote-control key code. */
    fun jsKeyFor(keyCode: Int): String? = when (keyCode) {
        KEYCODE_DPAD_DOWN -> "ArrowDown"
        KEYCODE_DPAD_UP -> "ArrowUp"
        KEYCODE_DPAD_LEFT -> "ArrowLeft"
        KEYCODE_DPAD_RIGHT -> "ArrowRight"
        KEYCODE_DPAD_CENTER, KEYCODE_ENTER -> "Enter"
        KEYCODE_BACK -> "Escape"
        else -> null
    }
}
