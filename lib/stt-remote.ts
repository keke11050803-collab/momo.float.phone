// lib/stt-remote.ts — 手机端语音转写（录音 → 服务端 ASR）
//
// Android WebView 里没有 Web Speech API，语音条没法边说边出字，只能「录一段 →
// POST 给自家 VPS 的 ear /asr，拿回转写文字」。服务端用硅基流动 SenseVoiceSmall，
// 先在服务器上 ffmpeg 统一转 16k 单声道 m4a，所以 WebView 录出的 webm/opus 也能转。
//
// key 与 lib/binaural.ts 共用同一把对外钥匙：网页里必然可见，泄露了也碰不到
// 留言机收件箱，更碰不到服务端的 API key。

const ENDPOINT = "https://050803.best/k-d187249d51a1c8eae7dfe3f3216687b7/ear/asr";
const ACCESS_KEY = "2f438bb630a7cd1af179fa604962df1d";
const TIMEOUT_MS = 45000;
const MIN_BYTES = 512;

function extFor(type: string): string {
    const t = (type || "").toLowerCase();
    if (t.includes("mp4") || t.includes("aac") || t.includes("m4a")) return "m4a";
    if (t.includes("ogg")) return "ogg";
    if (t.includes("wav")) return "wav";
    return "webm";
}

/** 把一段录音送上去转文字。失败抛错（错误文案可直接展示给用户）。 */
export async function transcribeVoiceBlob(blob: Blob): Promise<string> {
    if (!blob || blob.size < MIN_BYTES) throw new Error("录音太短，没听清");

    const form = new FormData();
    form.append("audio", blob, `voice.${extFor(blob.type)}`);

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
    try {
        const res = await fetch(`${ENDPOINT}?key=${ACCESS_KEY}`, {
            method: "POST",
            body: form,
            signal: ctrl ? ctrl.signal : undefined,
        });
        const raw = await res.text();
        let data: { ok?: unknown; text?: unknown; error?: unknown } = {};
        try {
            data = JSON.parse(raw);
        } catch {
            data = {};
        }
        if (!res.ok || data.ok === false) {
            const reason = typeof data.error === "string" && data.error ? data.error : `HTTP ${res.status}`;
            throw new Error(`转写服务出错（${reason}）`);
        }
        return typeof data.text === "string" ? data.text.trim() : "";
    } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") throw new Error("转写超时，网络不太好");
        throw e instanceof Error ? e : new Error("转写失败");
    } finally {
        if (timer) clearTimeout(timer);
    }
}
