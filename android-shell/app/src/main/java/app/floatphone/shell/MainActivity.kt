package app.floatphone.shell

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updateLayoutParams
import java.io.File
import java.io.FileOutputStream
import java.util.Locale

/**
 * Float 小手机安卓壳：全屏 WebView 直接加载线上站点。
 * 网页每次部署即时生效，本壳只负责原生能力（推送长连接、文件上下行、外链）。
 */
class MainActivity : AppCompatActivity() {

    companion object {
        val SITE_URL: String = BuildConfig.SITE_URL
        const val VERSION = "1.0.0"
        /** 来电接听等场景的站内深链（必须以 SITE_URL 开头，否则忽略） */
        const val EXTRA_OPEN_URL = "open_url"
        /** blob 导出每块原始字节数：太大会撑爆桥接字符串，太小会拖慢 */
        private const val BLOB_CHUNK_BYTES = 384 * 1024
    }

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    // blob:/data: 导出的落地状态。网页只能拿到 blob 地址，壳子要自己把内容取回来
    // 才能变成「下载」目录里的真文件，所以这里按块接收、先写到缓存文件，收完再搬进公共目录。
    private var blobOut: FileOutputStream? = null
    private var blobFile: File? = null
    private var blobName: String = ""
    private var blobMime: String = "application/octet-stream"
    private var blobReceivedChunks: Int = 0

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val data = result.data?.data
        callback.onReceiveValue(if (data != null) arrayOf(data) else emptyArray())
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) PushService.start(this)
    }

    // 网页侧 getUserMedia（通话按住说话、语音条录音、视频通话摄像头）触发的
    // WebView 权限请求：先要系统运行时权限，拿到后再转授给页面。
    // 不实现 onPermissionRequest 时 WebView 会静默拒绝，页面永远拿不到麦克风。
    private var pendingWebPermissionRequest: android.webkit.PermissionRequest? = null

    private val webPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val request = pendingWebPermissionRequest ?: return@registerForActivityResult
        pendingWebPermissionRequest = null
        val granted = request.resources.filter { resource ->
            webResourcePermissions(resource).all {
                ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
            }
        }
        if (granted.isEmpty()) request.deny() else request.grant(granted.toTypedArray())
    }

    private fun webResourcePermissions(resource: String): List<String> = when (resource) {
        android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE -> listOf(Manifest.permission.RECORD_AUDIO)
        android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE -> listOf(Manifest.permission.CAMERA)
        else -> emptyList()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 沉浸式全屏：内容铺到状态栏/导航栏底下，并把两条系统栏都藏起来，
        // 从屏幕边缘滑动时才临时浮现（BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE）。
        // 挖孔屏：默认不允许画进顶部挖孔/刘海区域，全屏后那里会露出窗口底色（黑条）。
        // 开启 SHORT_EDGES 后窗口延伸到挖孔区，页面可以铺满整屏。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        WindowCompat.setDecorFitsSystemWindows(window, false)
        hideSystemBars()
        // 音量键默认调媒体流：WebView 里的语音条/TTS 都走媒体流播放，
        // 不设的话短音频没在播时按键调的是铃声，用户感觉"音量键无效、声音巨大"
        volumeControlStream = AudioManager.STREAM_MUSIC

        webView = WebView(this)

        /*
         * 键盘：沉浸全屏（decorFits=false）下系统不会因为键盘把窗口变矮，网页只能自己在页面里
         * 把内容往上挪（见 styles/phone-shell.css 的 --mobile-keyboard-lift），挪的那一帧就是
         * 聊天输入栏闪一下。这里改成浏览器那套：键盘弹起时把 WebView 自身底部让出键盘的高度，
         * 网页跟着变矮，页面里不用再挪任何东西。
         * API < 30 不给 ime() 高度（返回 0），此时一切照旧，自动退回老行为。
         */
        val root = FrameLayout(this)
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom.coerceAtLeast(0)
            webView.updateLayoutParams<FrameLayout.LayoutParams> { bottomMargin = imeBottom }
            insets
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            userAgentString = "$userAgentString FloatShell/$VERSION"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        webView.addJavascriptInterface(ShellBridge(), "AndroidShell")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                val scheme = url.scheme ?: return false
                // 站内导航留在壳里；http(s) 外链和自定义协议（shortcuts:// 等）交给系统
                if (scheme == "http" || scheme == "https") {
                    if (url.host == Uri.parse(SITE_URL).host) return false
                    return runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, url)); true
                    }.getOrDefault(true)
                }
                return runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, url)); true
                }.getOrDefault(true)
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                // 网页用 <a download> 导出时才会把文件名交给 a[download]，DownloadListener 拿不到，
                // 所以页面一加载好就先埋两个钩子：记住文件名、暂缓收回 blob 地址。
                installDownloadHooks(view)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                val supported = request.resources.filter { webResourcePermissions(it).isNotEmpty() }
                if (supported.isEmpty()) { request.deny(); return }
                val missing = supported.flatMap { webResourcePermissions(it) }
                    .distinct()
                    .filter { ContextCompat.checkSelfPermission(this@MainActivity, it) != PackageManager.PERMISSION_GRANTED }
                if (missing.isEmpty()) { request.grant(supported.toTypedArray()); return }
                if (pendingWebPermissionRequest != null) { request.deny(); return }
                pendingWebPermissionRequest = request
                webPermissionLauncher.launch(missing.toTypedArray())
            }

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                filePathCallback?.onReceiveValue(emptyArray())
                filePathCallback = callback
                return runCatching {
                    fileChooserLauncher.launch(params.createIntent()); true
                }.getOrElse {
                    filePathCallback = null; false
                }
            }
        }

        // 备份导出等下载：普通链接交给系统下载管理器，落到公共下载目录；
        // blob:/data: 没有真实地址，得由壳子分块取回内容再自己写文件。
        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                Toast.makeText(this, "正在导出…", Toast.LENGTH_SHORT).show()
                startBlobDownload(url, mimeType)
                return@DownloadListener
            }
            runCatching {
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    addRequestHeader("User-Agent", userAgent)
                    addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        android.webkit.URLUtil.guessFileName(url, contentDisposition, mimeType),
                    )
                }
                (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
                Toast.makeText(this, "已开始下载到「下载」目录", Toast.LENGTH_SHORT).show()
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
            }
        })

        // 冷启动带深链（如来电接听）直接加载目标；否则加载首页
        webView.loadUrl(consumeOpenUrl(intent) ?: SITE_URL)
        ensurePushService()
    }

    /** 页面级钩子：记下 a[download] 的文件名；blob 地址被收回前先保住 2 分钟。 */
    private fun installDownloadHooks(view: WebView) {
        val script = """
(function(){
  if (window.__floatDownloadHooks) return;
  window.__floatDownloadHooks = 1;
  try {
    window.__floatKeepBlobs = window.__floatKeepBlobs || {};
    var click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function(){
      try {
        if (this.hasAttribute("download")) {
          window.__floatDownloadName = this.getAttribute("download") || "";
          var href = this.getAttribute("href") || "";
          if (href.indexOf("blob:") === 0) { window.__floatKeepBlobs[href] = 1; }
        }
      } catch (e) {}
      return click.apply(this, arguments);
    };
    var revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = function(u){
      try {
        if (typeof u === "string" && window.__floatKeepBlobs && window.__floatKeepBlobs[u]) {
          delete window.__floatKeepBlobs[u];
          setTimeout(function(){ try { revoke.call(URL, u); } catch (e) {} }, 120000);
          return;
        }
      } catch (e) {}
      return revoke.call(URL, u);
    };
  } catch (e) {}
})();
""".trimIndent()
        runCatching { view.evaluateJavascript(script, null) }
    }

    /** 开始一次 blob/data 导出：让页把内容按块推上来，壳子逐步落盘。 */
    private fun startBlobDownload(url: String, mimeType: String?) {
        val script = """
(function(){
  try {
    var CHUNK = $BLOB_CHUNK_BYTES;
    var url = ${jsLiteral(url)};
    var mime = ${jsLiteral(mimeType ?: "")};
    var kept = window.__floatKeepBlobs || (window.__floatKeepBlobs = {});
    kept[url] = 1;
    function toB64(bytes){
      var out = "";
      for (var i = 0; i < bytes.length; i += 0x8000) {
        out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(out);
    }
    function extFor(type){
      var map = { "application/zip": "zip", "application/x-zip-compressed": "zip",
        "application/json": "json", "text/plain": "txt", "text/csv": "csv",
        "text/markdown": "md", "application/pdf": "pdf" };
      return map[type] || "bin";
    }
    fetch(url).then(function(r){ return r.blob(); }).then(function(b){
      var total = Math.max(1, Math.ceil(b.size / CHUNK));
      var name = String(window.__floatDownloadName || "").trim();
      window.__floatDownloadName = "";
      var type = b.type || mime || "";
      if (!name) {
        var d = new Date();
        var p = function(n){ return (n < 10 ? "0" : "") + n; };
        name = "小手机导出-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate())
          + "-" + p(d.getHours()) + p(d.getMinutes()) + "." + extFor(type);
      }
      if (AndroidShell.beginBlob(name, type, b.size, total) !== "ok") return;
      var i = 0;
      function step(){
        if (i >= total) { AndroidShell.endBlob(); return; }
        var start = i * CHUNK;
        b.slice(start, Math.min(start + CHUNK, b.size)).arrayBuffer().then(function(buf){
          AndroidShell.pushBlobChunk(i, toB64(new Uint8Array(buf)));
          i++;
          setTimeout(step, 0);
        }).catch(function(e){ AndroidShell.failBlob(String(e)); });
      }
      step();
    }).catch(function(e){ AndroidShell.failBlob(String(e && e.message ? e.message : e)); });
  } catch (e) { AndroidShell.failBlob(String(e)); }
})();
""".trimIndent()
        runOnUiThread { runCatching { webView.evaluateJavascript(script, null) } }
    }

    /** 拼成 JS 字符串字面量，避免地址里的引号/换行把脚本弄坏。 */
    private fun jsLiteral(value: String): String {
        val sb = StringBuilder("\"")
        for (ch in value) {
            when {
                ch == '\\' -> sb.append("\\\\")
                ch == '"' -> sb.append("\\\"")
                ch == '\n' -> sb.append("\\n")
                ch == '\r' -> sb.append("\\r")
                ch == '\u2028' -> sb.append("\\u2028")
                ch == '\u2029' -> sb.append("\\u2029")
                else -> sb.append(ch)
            }
        }
        return sb.append("\"").toString()
    }

    private fun postToast(message: String) {
        runOnUiThread { runCatching { Toast.makeText(this, message, Toast.LENGTH_LONG).show() } }
    }

    private fun resetBlobState() {
        runCatching { blobOut?.close() }
        blobOut = null
        blobFile?.delete()
        blobFile = null
        blobReceivedChunks = 0
    }

    private fun safeFileName(raw: String, mime: String): String {
        var name = raw.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "").trim().trim('.')
        if (name.isEmpty()) name = "小手机导出"
        if (name.length > 96) name = name.take(96)
        if (!name.contains('.')) name += extensionForMime(mime)
        return name
    }

    private fun extensionForMime(mime: String): String {
        return when (mime.substringBefore(';').trim().lowercase(Locale.ROOT)) {
            "application/zip", "application/x-zip-compressed" -> ".zip"
            "application/json" -> ".json"
            "text/plain" -> ".txt"
            "text/csv" -> ".csv"
            "text/markdown" -> ".md"
            "application/pdf" -> ".pdf"
            else -> ".bin"
        }
    }

    /** 把缓存里的临时文件搬进系统「下载」目录（API 29+ 走 MediaStore，不用申请存储权限）。 */
    @android.annotation.TargetApi(Build.VERSION_CODES.Q)
    private fun moveToDownloads(src: File, name: String, mime: String) {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val uri = contentResolver.insert(collection, values)
            ?: throw IllegalStateException("系统没给下载目录")
        try {
            val output = contentResolver.openOutputStream(uri)
                ?: throw IllegalStateException("打不开下载目录")
            output.use { out -> src.inputStream().use { it.copyTo(out) } }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            contentResolver.update(uri, values, null, null)
        } catch (t: Throwable) {
            runCatching { contentResolver.delete(uri, null, null) }
            throw t
        }
    }

    /** 隐藏状态栏与底部导航条，保留边缘滑动临时唤出。 */
    private fun hideSystemBars() {
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    /** 某些机型在获得焦点/从后台返回时会自动恢复系统栏，这里补一次隐藏。 */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    /** singleTask：App 已在运行时（如全屏来电页接听）通过 onNewIntent 送达深链 */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val target = consumeOpenUrl(intent) ?: return
        // SPA 已加载：loadUrl 到同页 hash 只触发 hashchange，不会整页重载
        webView.loadUrl(target)
    }

    private fun consumeOpenUrl(intent: Intent?): String? {
        val target = intent?.getStringExtra(EXTRA_OPEN_URL) ?: return null
        intent.removeExtra(EXTRA_OPEN_URL)
        return target.takeIf { it.startsWith(SITE_URL) }
    }

    private fun ensurePushService() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            PushService.start(this)
        }
    }

    override fun onDestroy() {
        CookieManager.getInstance().flush()
        webView.destroy()
        super.onDestroy()
    }

    /** 暴露给网页的原生桥（网页侧可用 window.AndroidShell 特性检测壳环境）。 */
    inner class ShellBridge {
        @JavascriptInterface
        fun getVersion(): String = VERSION

        /** 打开本应用的系统设置页（引导用户关电池限制、开自启动）。 */
        @JavascriptInterface
        fun openAppSettings() {
            runCatching {
                startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }

        /**
         * 发系统通知。安卓 WebView 根本不实现网页 Notification API，
         * 网页侧检测到壳环境就改走这个方法。
         */
        @JavascriptInterface
        fun notify(title: String, body: String) {
            runCatching {
                val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                val channelId = "shell_web"
                if (Build.VERSION.SDK_INT >= 26) {
                    manager.createNotificationChannel(
                        NotificationChannel(channelId, "网页通知", NotificationManager.IMPORTANCE_HIGH),
                    )
                }
                val open = PendingIntent.getActivity(
                    this@MainActivity, 0,
                    Intent(this@MainActivity, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_IMMUTABLE,
                )
                val notification = NotificationCompat.Builder(this@MainActivity, channelId)
                    .setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle(title.ifEmpty { "小手机" })
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setContentIntent(open)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .build()
                manager.notify((System.currentTimeMillis() % 100000).toInt(), notification)
            }
        }

        /** 请求忽略电池优化（保活关键一步）。 */
        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun requestIgnoreBatteryOptimization() {
            runCatching {
                startActivity(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }

        /**
         * blob 导出：页把整段内容切成小块推上来，壳子接一块写一块。
         * 返回值约定："ok" 继续推，其他值页侧直接停手。
         */
        @JavascriptInterface
        fun beginBlob(name: String, mime: String, size: Long, totalChunks: Int): String {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                postToast("这台手机系统太老（安卓 9 以下），暂时存不了文件")
                return "unsupported"
            }
            resetBlobState()
            return runCatching {
                val dir = File(cacheDir, "blob-export").apply { mkdirs() }
                val file = File(dir, "pending-" + System.currentTimeMillis() + ".bin")
                blobFile = file
                blobOut = FileOutputStream(file)
                blobName = safeFileName(name, mime)
                blobMime = mime.trim().ifEmpty { "application/octet-stream" }
                blobReceivedChunks = 0
                "ok"
            }.getOrElse {
                resetBlobState()
                postToast("导出失败：缓存目录不可写")
                "error"
            }
        }

        @JavascriptInterface
        fun pushBlobChunk(index: Int, base64: String) {
            val out = blobOut ?: return
            runCatching {
                out.write(android.util.Base64.decode(base64, android.util.Base64.NO_WRAP))
                blobReceivedChunks += 1
            }.onFailure {
                resetBlobState()
                postToast("导出失败：" + (it.message ?: "写入出错"))
            }
        }

        @JavascriptInterface
        fun endBlob() {
            val out = blobOut
            val file = blobFile
            val name = blobName
            val mime = blobMime
            val received = blobReceivedChunks
            out?.let { runCatching { it.flush(); it.close() } }
            blobOut = null
            blobFile = null
            if (file == null) return
            if (received <= 0 && file.length() == 0L) {
                file.delete()
                postToast("导出失败：没收到内容")
                return
            }
            Thread {
                val error = runCatching { moveToDownloads(file, name, mime) }.exceptionOrNull()
                file.delete()
                postToast(
                    if (error == null) "已保存到「下载」：$name"
                    else "保存失败：" + (error.message ?: "未知错误"),
                )
            }.start()
        }

        @JavascriptInterface
        fun failBlob(message: String) {
            val idle = blobOut == null && blobFile == null
            resetBlobState()
            if (idle) postToast("导出失败：" + message.take(120))
        }
    }
}
