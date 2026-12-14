package app.floatphone.shell

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.io.File
import java.util.concurrent.atomic.AtomicReference

/** Shared lease for the Activity, overlay and system recognizer. Each instance has one owner thread. */
internal class HoldRecorder(private val context: Context, private val handler: Handler) {
    companion object {
        private val lease = AtomicReference<Any?>(null)
        fun claim(owner: Any) = lease.compareAndSet(null, owner)
        fun release(owner: Any) { lease.compareAndSet(owner, null) }
        val busy get() = lease.get() != null
    }

    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var timeout: Runnable? = null
    val active get() = recorder != null

    fun start(limitMs: Long, failed: (String) -> Unit): String? {
        check(Looper.myLooper() == handler.looper)
        if (!claim(this)) return "小坊已有录音或语音识别在运行"
        var stage = "创建录音器"
        try {
            val output = File.createTempFile("hold-", ".m4a", context.cacheDir)
            file = output
            @Suppress("DEPRECATION")
            val mic = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
            recorder = mic
            stage = "配置麦克风"
            mic.setAudioSource(MediaRecorder.AudioSource.MIC)
            mic.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            mic.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            mic.setAudioChannels(1)
            mic.setAudioSamplingRate(16000)
            mic.setAudioEncodingBitRate(32000)
            mic.setOutputFile(output.absolutePath)
            fun abort(reason: String) {
                if (recorder !== mic) return
                finish(false)
                failed(reason)
            }
            mic.setOnErrorListener { _, what, extra -> handler.post { abort("原生录音中断（$what/$extra）") } }
            stage = "准备录音"
            mic.prepare()
            stage = "启动麦克风"
            mic.start()
            timeout = Runnable { abort("录音已超时，请分段重录") }.also { handler.postDelayed(it, limitMs) }
            return null
        } catch (e: Exception) {
            finish(false)
            return "原生${stage}失败（${e.javaClass.simpleName}）"
        }
    }

    fun finish(keep: Boolean): ByteArray? {
        timeout?.let { handler.removeCallbacks(it) }
        timeout = null
        val mic = recorder
        recorder = null
        val output = file
        file = null
        try {
            val stopped = mic != null && runCatching { mic.stop() }.isSuccess
            runCatching { mic?.release() }
            if (!keep || !stopped || output == null || output.length() !in 1L..1_500_000L) return null
            return runCatching { output.readBytes() }.getOrNull()
        } finally {
            runCatching { output?.delete() }
            release(this)
        }
    }
}
