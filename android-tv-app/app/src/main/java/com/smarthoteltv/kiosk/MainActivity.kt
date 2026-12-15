package com.smarthoteltv.kiosk

import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private val mainHandler = Handler(Looper.getMainLooper())

    // The one server this kiosk talks to, fixed at build time (AUD-041; see build.gradle.kts).
    private val serverUrl = BuildConfig.KIOSK_SERVER_URL.trimEnd('/')

    /** URL of the page currently loaded; read by the JS bridge on its own thread. */
    @Volatile
    private var currentUrl: String = ""
    private val prefsName = "smart_hotel_tv"
    private val keyPairedUrl = "paired_room_url"
    private val logTag = "SmartHotelKiosk"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep screen awake and immersive fullscreen
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUi()

        // Debug builds only: lets the emulator E2E test read the page over DevTools.
        // Release builds never expose the WebView to a debugger.
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)

        webView = WebView(this)
        setContentView(webView)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        val prefs = getSharedPreferences(prefsName, MODE_PRIVATE)

        webView.webViewClient = object : WebViewClient() {
            // Stay on the configured server: other sites never load inside the kiosk.
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean = !isTrusted(request?.url?.toString())

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                currentUrl = url ?: ""
            }

            // DEF-007 Fix: Persist paired /tv/:roomId URL automatically across reboots
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                currentUrl = url ?: ""
                savePairedUrl(url)
            }

            // Pairing moves /pair -> /tv/<room> with history.replaceState, which fires no
            // onPageFinished; without this the kiosk reopened the pairing page after a restart
            // (found by the emulator E2E).
            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                currentUrl = url ?: currentUrl
                savePairedUrl(url)
            }

            private fun savePairedUrl(url: String?) {
                if (KioskPolicy.isPairedTvPage(url, serverUrl)) {
                    prefs.edit().putString(keyPairedUrl, url).apply()
                }
            }

            // Auto-retry if hotel Wi-Fi is still connecting right after room power-on
            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    mainHandler.postDelayed({ webView.reload() }, 5000)
                }
            }
        }

        // A saved URL from another server (e.g. an older build) is ignored.
        webView.loadUrl(KioskPolicy.startUrl(prefs.getString(keyPairedUrl, null), serverUrl))
    }

    private fun isTrusted(url: String?): Boolean = KioskPolicy.isTrusted(url, serverUrl)

    /**
     * Exposed to JavaScript. Every call is refused unless the page currently loaded comes
     * from the configured server, so a page reached by any other means cannot launch apps
     * or clear the pairing (AUD-041).
     */
    inner class AndroidBridge {
        @JavascriptInterface
        fun launchApp(packageName: String) {
            if (!isTrusted(currentUrl)) return
            if (!KioskPolicy.isValidPackageName(packageName)) return
            mainHandler.post {
                val intent = packageManager.getLaunchIntentForPackage(packageName)
                if (intent != null) {
                    startActivity(intent)
                }
            }
        }

        @JavascriptInterface
        fun clearPairedRoom() {
            if (!isTrusted(currentUrl)) return
            val prefs = getSharedPreferences(prefsName, MODE_PRIVATE)
            prefs.edit().remove(keyPairedUrl).apply()
        }

        /**
         * Clears the guest's Netflix / YouTube / Prime Video logins at checkout. Works only when the
         * kiosk is device owner (provision.sh with DEVICE_OWNER=1) on Android 9+. Returns true only
         * if the clear was requested for at least one installed streaming app; false when the page is
         * not the configured server, the box is not device owner, or none of the apps is installed.
         */
        @JavascriptInterface
        fun clearStreamingAppData(): Boolean {
            if (!isTrusted(currentUrl)) return false
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
            val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return false
            if (!dpm.isDeviceOwnerApp(packageName)) return false
            val admin = ComponentName(this@MainActivity, KioskAdminReceiver::class.java)
            var requested = 0
            for (pkg in KioskPolicy.STREAMING_APP_PACKAGES) {
                if (!isInstalled(pkg)) continue
                try {
                    dpm.clearApplicationUserData(admin, pkg, mainExecutor) { cleared, succeeded ->
                        Log.i(logTag, "clearApplicationUserData($cleared) succeeded=$succeeded")
                    }
                    requested++
                } catch (e: SecurityException) {
                    Log.w(logTag, "clearApplicationUserData($pkg) refused", e)
                }
            }
            return requested > 0
        }
    }

    private fun isInstalled(pkg: String): Boolean = try {
        packageManager.getPackageInfo(pkg, 0)
        true
    } catch (_: PackageManager.NameNotFoundException) {
        false
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    @Suppress("DEPRECATION")
    private fun hideSystemUi() {
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        )
    }

    // Forward TV remote D-pad keys + OK/Enter + Back directly into the React TV Display
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            val jsKey = KioskPolicy.jsKeyFor(event.keyCode)
            if (jsKey != null) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new KeyboardEvent('keydown', { key: '$jsKey', bubbles: true }));",
                    null
                )
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }
}
