package app.floatphone.shell

import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * 后台心跳：宿主退到后台时，由原生线程每 3 秒敲一次网页。
 *
 * 为什么需要它：网页侧的「追发」（角色主动追来消息）全靠 `bgSetInterval(pollSchedules, 3000)`
 * 这个网页计时器驱动。App 一退到后台，WebView 的计时器会被系统冻结甚至节流，轮询就停摆——
 * 表现正是「浮窗挂着时角色不追发，点回 App 才刚开始生成」（用户实测：点回去那一刻才开始生成，
 * 说明后台根本没跑过，不是「跑了没显示」）。
 *
 * 原生线程不受这个冻结影响，`evaluateJavascript` 会真实执行一段页面 JS。页面收到
 * `shell-bg-tick` 后立刻补跑一次追发轮询（见 lib/follow-up-service.ts 的 pollFromShellTick），
 * 于是人不在 App 里也照常按设定延迟发出。
 *
 * 前台不敲：这时网页自己的定时器是活的，敲了只白耗电。心跳线程本身很轻（睡 3 秒干一次，
 * 只有退到后台且网页还活着时才发一条事件），随 App 进程存活，Activity 重建也不受影响。
 */
object ShellHeartbeat {

    private const val INTERVAL_MS = 3000L

    @Volatile
    private var worker: Thread? = null

    /** App 退到后台时调用：起心跳线程（已在跑就什么都不做）。 */
    @Synchronized
    fun start() {
        if (worker?.isAlive == true) return
        worker = thread(name = "shell-host-heartbeat") {
            while (true) {
                try {
                    Thread.sleep(INTERVAL_MS)
                } catch (e: InterruptedException) {
                    break
                }
                if (ShellBus.hostForeground) continue
                if (!ShellBus.isWebAlive()) continue
                runCatching {
                    ShellBus.dispatchHostEvent(
                        "shell-bg-tick",
                        JSONObject().put("at", System.currentTimeMillis()),
                    )
                }
            }
        }
    }

    /** App 回到前台时调用：停掉心跳，交还给网页自己的定时器。 */
    @Synchronized
    fun stop() {
        worker?.interrupt()
        worker = null
    }
}
