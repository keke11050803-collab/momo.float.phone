// ── 省电模式（低配模式）────────────────────────────────────────────
//
// 背景：全站样式里有 600+ 处 backdrop-filter（毛玻璃），安卓 GPU 逐帧算模糊，
// 低端机/WebView 里会明显掉帧。省电模式打开后全局关掉毛玻璃与大部分装饰动画。
//
// 实现：只改 <html> 上的一个 class（perf-lite），样式写在 app/globals.css。
// 存储用 localStorage 而不是 IndexedDB：首屏要在一帧之内就知道用户选了什么，
// IndexedDB 是异步的，来不及，会造成「先糊一下再变实」。

export const PERF_LITE_CLASS = "perf-lite";
export const PERF_LITE_STORAGE_KEY = "float-perf-lite";

/** 读当前是否开启省电模式。只在浏览器里可用。 */
export function isPerfLiteEnabled(): boolean {
    if (typeof window === "undefined") return false;
    try {
        // 以 <html> 上的 class 为准（首屏脚本已经打过），localStorage 作为兜底
        if (document.documentElement.classList.contains(PERF_LITE_CLASS)) return true;
        return window.localStorage.getItem(PERF_LITE_STORAGE_KEY) === "1";
    } catch {
        return false;
    }
}

/** 开关省电模式：立刻生效 + 记住选择。 */
export function setPerfLiteEnabled(enabled: boolean): void {
    if (typeof window === "undefined") return;
    try {
        document.documentElement.classList.toggle(PERF_LITE_CLASS, enabled);
    } catch {
        /* classList 不会抛，保险起见 */
    }
    try {
        if (enabled) {
            window.localStorage.setItem(PERF_LITE_STORAGE_KEY, "1");
        } else {
            window.localStorage.removeItem(PERF_LITE_STORAGE_KEY);
        }
    } catch {
        /* 隐私模式写不进去就算了，本次会话仍然生效 */
    }
}

/**
 * 首屏防抖脚本（内联到 <head>，在样式生效前跑，避免闪一下毛玻璃）。
 * 只有用户手动开过才生效；不在这里自动判断机型 —— 自动判断容易误伤高端机，
 * 交给用户在设置里自己开关。
 */
export const PERF_LITE_BOOT_SCRIPT = `try{if(localStorage.getItem("${PERF_LITE_STORAGE_KEY}")==="1"){document.documentElement.classList.add("${PERF_LITE_CLASS}")}}catch(e){}`;