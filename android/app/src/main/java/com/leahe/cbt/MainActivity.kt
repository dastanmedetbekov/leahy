package com.leahe.cbt

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var dbHelper: LeaheDbHelper
    private lateinit var localServer: LocalApiServer
    private lateinit var lanSyncManager: LanSyncManager
    private lateinit var externalSyncManager: ExternalSyncManager

    private var lastTopInset = 0
    private var lastRightInset = 0
    private var lastBottomInset = 0
    private var lastLeftInset = 0
    private var lastImeBottomInset = 0

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingExportContent: String? = null

    private val filePickerLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        if (uri != null) {
            cb?.onReceiveValue(arrayOf(uri))
        } else {
            cb?.onReceiveValue(null)
        }
    }

    private val exportDocumentLauncher = registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri: Uri? ->
        val content = pendingExportContent
        pendingExportContent = null
        if (uri != null && content != null) {
            try {
                contentResolver.openOutputStream(uri)?.use { out ->
                    out.write(content.toByteArray(Charsets.UTF_8))
                    out.flush()
                }
            } catch (_: Exception) {
            }
        }
    }

    private val safTreePicker = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri: Uri? ->
        if (uri != null) {
            try {
                contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            } catch (_: Exception) {
            }
            val cfg = dbHelper.getSyncConfig()
            cfg.external.saf_uri = uri.toString()
            dbHelper.saveSyncConfig(cfg)
            val safeUriJson = LeaheJson.gson.toJson(uri.toString())
            webView.post {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('leahe-saf-selected', { detail: { uri: $safeUriJson } }));",
                    null,
                )
            }
        }
    }

    private val qrScannerLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents
        if (!raw.isNullOrBlank()) {
            val safeRawJson = LeaheJson.gson.toJson(raw)
            webView.post {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('leahe-qr-scanned', { detail: { raw: $safeRawJson } }));",
                    null,
                )
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)

        dbHelper = LeaheDbHelper(this)
        val assetProvider = AndroidAssetProvider(assets)
        val catalogProvider = JsonCatalogProvider { assetProvider.readAssetText(it) }

        val notesDir = File(filesDir, "notes").apply { mkdirs() }
        val extSyncDir = File(filesDir, "leahe_external_sync").apply { mkdirs() }
        val gitRepoDir = File(filesDir, "leahe_git_repo").apply { mkdirs() }

        externalSyncManager = ExternalSyncManager(
            context = this,
            store = dbHelper,
            defaultSyncDir = extSyncDir,
            defaultNotesDir = notesDir,
        )
        lanSyncManager = LanSyncManager(
            context = this,
            store = dbHelper,
            catalogProvider = catalogProvider,
            assetProvider = assetProvider,
        )
        localServer = LocalApiServer(
            store = dbHelper,
            catalogProvider = catalogProvider,
            assetProvider = assetProvider,
            host = "127.0.0.1",
            requestedPort = 0,
            notesDir = notesDir,
            defaultExternalSyncDir = extSyncDir,
            defaultGitRepoDir = gitRepoDir,
            externalSyncManager = externalSyncManager,
            lanTokenProvider = { dbHelper.getSyncConfig().lan.token },
            lanSyncManager = lanSyncManager,
        )
        localServer.start()

        val initialCfg = dbHelper.getSyncConfig()
        if (initialCfg.lan.enabled) {
            lanSyncManager.startLanServer(initialCfg.lan.port, initialCfg.lan.token)
        }

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(0xFF161614.toInt())
        }
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
        }
        webView.addJavascriptInterface(LeaheAndroidBridge(), "LeaheAndroid")
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback
                val accepts = fileChooserParams?.acceptTypes
                    ?.mapNotNull { it?.trim()?.takeIf { s -> s.isNotEmpty() } }
                    ?.toTypedArray()
                val mimeTypes = if (!accepts.isNullOrEmpty()) arrayOf("application/json", "text/*", "*/*") else arrayOf("*/*")
                return try {
                    filePickerLauncher.launch(mimeTypes)
                    true
                } catch (_: Exception) {
                    fileChooserCallback = null
                    false
                }
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                injectSafeAreaInsets()
            }
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            lastTopInset = bars.top
            lastRightInset = bars.right
            lastBottomInset = bars.bottom
            lastLeftInset = bars.left
            lastImeBottomInset = ime.bottom
            injectSafeAreaInsets()
            insets
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        webView.evaluateJavascript(
                            "(function(){ return !!(window.__LEAHE_ON_BACK__ && window.__LEAHE_ON_BACK__()); })()",
                        ) { handled ->
                            if (handled != "true") {
                                isEnabled = false
                                onBackPressedDispatcher.onBackPressed()
                                isEnabled = true
                            }
                        }
                    }
                }
            },
        )

        webView.loadUrl("http://127.0.0.1:${localServer.port}/")
    }

    private fun injectSafeAreaInsets() {
        val density = resources.displayMetrics.density
        val js = SafeAreaHelper.buildSafeAreaJs(
            topPx = lastTopInset,
            rightPx = lastRightInset,
            bottomPx = lastBottomInset,
            leftPx = lastLeftInset,
            density = density,
        )
        val imeCssPx = SafeAreaHelper.pxToCssPx(lastImeBottomInset, density)
        val imeJs = "document.documentElement.style.setProperty('--leahe-ime-bottom', '${imeCssPx}px');"
        webView.post {
            webView.evaluateJavascript(js, null)
            webView.evaluateJavascript(imeJs, null)
        }
    }

    override fun onDestroy() {
        try {
            lanSyncManager.stopLanServer()
        } catch (_: Exception) {
        }
        try {
            localServer.stop()
        } catch (_: Exception) {
        }
        try {
            dbHelper.close()
        } catch (_: Exception) {
        }
        super.onDestroy()
    }

    inner class LeaheAndroidBridge {
        @JavascriptInterface
        fun pickSyncDirectory() {
            runOnUiThread {
                safTreePicker.launch(null)
            }
        }

        @JavascriptInterface
        fun scanSyncQr() {
            runOnUiThread {
                val options = ScanOptions().apply {
                    setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                    setPrompt("")
                    setBeepEnabled(false)
                    setOrientationLocked(false)
                    setBarcodeImageEnabled(false)
                }
                qrScannerLauncher.launch(options)
            }
        }

        @JavascriptInterface
        fun exportFile(filename: String, mimeType: String, content: String) {
            runOnUiThread {
                pendingExportContent = content
                val safeName = filename.trim().ifEmpty { "leahe-export.txt" }
                try {
                    exportDocumentLauncher.launch(safeName)
                } catch (_: Exception) {
                    pendingExportContent = null
                }
            }
        }

        @JavascriptInterface
        fun getPlatform(): String = "android"

        @JavascriptInterface
        fun getSafeAreaInsetsJson(): String {
            val density = resources.displayMetrics.density
            return LeaheJson.gson.toJson(
                linkedMapOf(
                    "top" to SafeAreaHelper.pxToCssPx(lastTopInset, density),
                    "right" to SafeAreaHelper.pxToCssPx(lastRightInset, density),
                    "bottom" to SafeAreaHelper.pxToCssPx(lastBottomInset, density),
                    "left" to SafeAreaHelper.pxToCssPx(lastLeftInset, density),
                ),
            )
        }
    }
}
