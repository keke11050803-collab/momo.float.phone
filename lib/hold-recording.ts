// Only one press can own the capture device. WebView injects this port before page scripts.
type MicPort = {
    postMessage(data: string): void;
    onmessage: ((event: MessageEvent<string>) => void) | null;
};
function port(): MicPort | undefined {
    if (typeof window === "undefined" || window !== window.top) return;
    return (window as Window & { FloatHoldMic?: MicPort }).FloatHoldMic;
}
export function isCallRecordingSupported() {
    return !!port() || (typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
}
export type ActiveCallRecording = { stop(): Promise<Blob | null>; cancel(): void };
type Params = { signal: AbortSignal; voiceMessage?: boolean; onFailure(message: string): void };
let occupied = false;

export async function startCallRecording(params: Params): Promise<ActiveCallRecording> {
    if (occupied) throw new Error("上一段录音还在关闭，请稍后再按住");
    if (!isCallRecordingSupported()) throw new Error("当前环境不支持录音，可以切换到文字输入");
    occupied = true;
    const { signal } = params;
    let done = false;
    let stopping = false;
    let timer: ReturnType<typeof setTimeout>;
    let dispose = () => {};
    let stopDevice: () => void;
    let resolve: (blob: Blob | null) => void;
    const output = new Promise<Blob | null>(r => { resolve = r; });
    function finish(blob: Blob | null = null, error?: string) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        try { dispose(); } finally { occupied = false; resolve(blob); }
        if (error && !signal.aborted) params.onFailure(error);
    }
    function cancel() { finish(); }
    function watchdog(ms: number, message: string) {
        clearTimeout(timer);
        timer = setTimeout(() => finish(null, message), ms);
    }
    function stop() {
        if (!done && !stopping) {
            stopping = true;
            watchdog(6000, "录音结束超时，请重录");
            try { stopDevice(); } catch { finish(null, "无法结束录音，请重录"); }
        }
        return output;
    }
    try {
        if (signal.aborted) throw new Error("录音已取消");
        const native = port();
        if (native) {
            const id = crypto.randomUUID();
            const send = (op: string) => native.postMessage(JSON.stringify({ op, id, voiceMessage: !!params.voiceMessage }));
            await new Promise<void>((ready, reject) => {
                let started = false;
                let ended = false;
                function failed(message: string) {
                    if (started) finish(null, message);
                    else reject(new Error(message));
                }
                native.onmessage = e => {
                    if (done) return;
                    try {
                        const event = JSON.parse(e.data);
                        if (event.id !== id) return;
                        if (event.error) { ended = true; failed(event.error); return; }
                        if (event.ready) { started = true; ready(); return; }
                        if (stopping && event.audio) {
                            const data = Uint8Array.from(atob(event.audio), c => c.charCodeAt(0));
                            ended = true;
                            finish(new Blob([data], { type: "audio/mp4" }));
                        }
                    } catch { failed("原生录音数据读取失败"); }
                };
                dispose = () => {
                    native.onmessage = null;
                    if (!ended) { try { send("cancel"); } catch { /* page gone */ } }
                    if (!started) reject(new Error("录音已取消"));
                };
                signal.addEventListener("abort", cancel, { once: true });
                stopDevice = () => send("stop");
                timer = setTimeout(() => failed("原生麦克风启动超时"), 8000);
                send("start");
            });
        } else {
            // A pending getUserMedia cannot be aborted. Keep the lease until its tracks are released.
            const stream = await openStream(signal);
            dispose = () => stream.getTracks().forEach(track => { try { track.stop(); } catch { /* closed */ } });
            if (signal.aborted) throw new Error("录音已取消");
            const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(m => MediaRecorder.isTypeSupported?.(m));
            const chunks: Blob[] = [];
            try {
                const recorder = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 }) : new MediaRecorder(stream);
                const release = dispose;
                dispose = () => {
                    recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
                    try { if (recorder.state !== "inactive") recorder.stop(); } catch { /* release anyway */ }
                    release();
                };
                recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
                recorder.onerror = () => finish(null, "网页录音器出错，请重新录制");
                recorder.onstop = () => {
                    if (!stopping) { finish(null, "网页录音意外中断"); return; }
                    finish(chunks.length ? new Blob(chunks, { type: recorder.mimeType || "audio/webm" }) : null);
                };
                stopDevice = () => recorder.stop();
                recorder.start();
                signal.addEventListener("abort", cancel, { once: true });
            } catch (error) { throw new Error(`网页录音器启动失败（${(error as Error).name}）`); }
        }
        if (done || signal.aborted) throw new Error("录音已取消");
        watchdog(params.voiceMessage ? 180000 : 60000, "录音超时，请分段重录");
        return { stop, cancel };
    } catch (error) {
        finish();
        throw error;
    }
}

async function openStream(signal: AbortSignal) {
    const requests = [true, { echoCancellation: false, noiseSuppression: false, autoGainControl: false }] as const;
    for (const audio of requests) {
        if (signal.aborted) throw new Error("录音已取消");
        try { return await navigator.mediaDevices.getUserMedia({ audio }); }
        catch (e) {
            const name = (e as Error)?.name || "未知错误";
            if (audio === true && (name === "NotReadableError" || name === "TrackStartError")) continue;
            if (name === "NotAllowedError") throw new Error("请在前台允许小坊使用麦克风");
            if (name === "NotFoundError") throw new Error("系统未找到可用麦克风");
            throw new Error(`网页麦克风启动失败（${name}）`);
        }
    }
    throw new Error("网页麦克风启动失败");
}
