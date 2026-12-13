// Worker timers with native-shell heartbeat recovery for Android WebView.
// Workers may also be suspended in the background. Native events flush due tasks.
let worker: Worker | null = null;
type TimerTask = { callback: () => void; due: number; interval: number; nativeId?: ReturnType<typeof setTimeout> };
const tasks = new Map<string, TimerTask>();
let idCounter = 0;
let listening = false;
function runTask(id: string, timerFired = false): void {
    const task = tasks.get(id);
    if (!task || (!timerFired && Date.now() < task.due)) return;
    if (task.interval > 0) task.due = Date.now() + task.interval;
    else {
        tasks.delete(id);
        worker?.postMessage({ type: "stop", id });
        if (task.nativeId !== undefined) clearInterval(task.nativeId);
    }
    try { task.callback(); } catch (error) { console.error("[bg-timer] callback failed", error); }
}
function onShellTick(event: Event): void {
    if (event.type === "shell-call-overlay" && (event as CustomEvent).detail?.action !== "tick") return;
    for (const id of Array.from(tasks.keys())) runTask(id);
}
function ensureWorker(): Worker | null {
    if (typeof window === "undefined") return null;
    if (!listening) {
        window.addEventListener("shell-bg-tick", onShellTick);
        window.addEventListener("shell-call-overlay", onShellTick);
        listening = true;
    }
    if (worker || typeof Worker === "undefined") return worker;
    try {
        const created = new Worker("/timer-worker.js");
        worker = created;
        created.onmessage = event => { if (event.data.type === "tick") runTask(event.data.id, true); };
        created.onerror = () => {
            if (worker !== created) return;
            created.terminate(); worker = null;
            for (const [id, task] of tasks) {
                if (task.nativeId !== undefined) continue;
                task.nativeId = setInterval(() => runTask(id), Math.max(10, task.interval || 100));
            }
        };
    } catch { worker = null; }
    return worker;
}
function schedule(callback: () => void, ms: number, repeat: boolean): () => void {
    const w = ensureWorker();
    const id = `bg_${++idCounter}`;
    const delay = Math.max(1, ms);
    const task: TimerTask = { callback, due: Date.now() + delay, interval: repeat ? delay : 0 };
    tasks.set(id, task);
    if (w) w.postMessage({ type: repeat ? "start-interval" : "start-timeout", id, ms: delay });
    else task.nativeId = repeat
        ? setInterval(() => runTask(id), delay)
        : setTimeout(() => runTask(id, true), delay);
    return () => {
        tasks.delete(id);
        w?.postMessage({ type: "stop", id });
        if (task.nativeId !== undefined) clearInterval(task.nativeId);
    };
}
export function bgSetInterval(callback: () => void, ms: number): () => void { return schedule(callback, ms, true); }
export function bgSetTimeout(callback: () => void, ms: number): () => void { return schedule(callback, ms, false); }
export function bgDelay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
        let cancel = () => {};
        const onAbort = () => { cancel(); reject(new DOMException("Aborted", "AbortError")); };
        cancel = bgSetTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}
export function bgTimerCleanup(): void {
    if (worker) { worker.postMessage({ type: "stop-all" }); worker.terminate(); worker = null; }
    for (const task of tasks.values()) if (task.nativeId !== undefined) clearInterval(task.nativeId);
    tasks.clear();
    if (listening && typeof window !== "undefined") {
        window.removeEventListener("shell-bg-tick", onShellTick);
        window.removeEventListener("shell-call-overlay", onShellTick);
    }
    listening = false;
}
