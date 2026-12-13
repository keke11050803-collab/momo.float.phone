// lib/stt-cloud.ts — 云端语音识别（按住说话）
//
// 非 iOS 设备的通话不再依赖浏览器 Web Speech API（国内安卓基本不可用，且持续
// 开麦会把整页音频会话钉在通话模式）。改为微信式按住说话：按住用 MediaRecorder
// 录一段音，松手后发给 OpenAI 兼容的 /audio/transcriptions 转文字。麦克风只在
// 按住的几秒内打开，松手立刻释放，不再有音频会话残留问题。
// iOS 保持原有 Web Speech 免提方案（见 tts-service.ts 的会话说明）。

import { loadBindingConfig, loadVoiceConfigs, resolveBinding } from "./settings-storage";
import type { VoiceApiConfig } from "./settings-types";

export type CloudSttConfig = {
    baseUrl: string;
    apiKey: string;
    model: string;
};

const DEFAULT_STT_MODEL = "whisper-1";
// 硅基流动：/audio/transcriptions 与 OpenAI 同格式（multipart，回 {text}），
// 所以只当成「另一种接口地址 + 另一种默认模型」，请求代码完全复用。
const SILICONFLOW_BASE_URL = "https://api.siliconflow.cn/v1";
const DEFAULT_SILICONFLOW_STT_MODEL = "FunAudioLLM/SenseVoiceSmall";
const TRANSCRIBE_TIMEOUT_MS = 60_000;
// 录音兜底上限：忘记松手/指针事件丢失时自动停，避免无限占用麦克风
const MAX_RECORDING_MS = 60_000;

export function toCloudSttConfig(config: VoiceApiConfig | undefined | null): CloudSttConfig | null {
    if (!config) return null;
    if (config.enableSTT === false) return null;
    if (!config.apiKey?.trim()) return null;
    if (config.provider === "SiliconFlow") {
        return {
            baseUrl: (config.baseUrl || SILICONFLOW_BASE_URL).trim().replace(/\/+$/, ""),
            apiKey: config.apiKey.trim(),
            model: config.sttModel?.trim() || DEFAULT_SILICONFLOW_STT_MODEL,
        };
    }
    // 这些家只负责发声，没有 /audio/transcriptions，打过去只会白等一个 404。
    if (config.provider === "Minimax" || config.provider === "FishAudio" || config.provider === "ElevenLabs") {
        return null;
    }
    // 其余（OpenAI、中转、自建）只要有地址就按 OpenAI 兼容接口试一次：
    // 失败会自动换下一条候选，总比「明明配了却一个候选都没有」强。
    if (config.provider !== "OpenAI" && !config.baseUrl?.trim()) return null;
    return {
        baseUrl: (config.baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, ""),
        apiKey: config.apiKey.trim(),
        model: config.sttModel?.trim() || DEFAULT_STT_MODEL,
    };
}

/**
 * 按优先级列出所有可用的云端识别配置：
 *   1. 角色/全局的「语音转文字」专用绑定（sttConfigId）——识别单独指定，不受合成方案影响；
 *   2. 角色的语音方案（voiceConfigId，兼容老用户的绑定习惯）；
 *   3. 其余配置按顺序兜底（同接口不同 Key 也算两条）。
 * 前一条失败（超时、额度、服务商抽风）就试下一条，这样「主用 OpenAI / 备用硅基流动」
 * 才真的能兜住，而不是主用一挂就整条按住说话废掉。
 */
export function resolveCloudSttCandidates(characterId?: string, appId = "chat"): CloudSttConfig[] {
    const configs = loadVoiceConfigs();
    const ordered: CloudSttConfig[] = [];
    const seen = new Set<string>();
    const push = (config: VoiceApiConfig | undefined) => {
        const cloud = toCloudSttConfig(config);
        if (!cloud) return;
        // 同一个接口 + 同一把钥匙才算重复；同接口不同 key 是有效备用（额度/封号各不相干）。
        const key = `${cloud.baseUrl}|${cloud.apiKey}`;
        if (seen.has(key)) return;
        seen.add(key);
        ordered.push(cloud);
    };
    const slot = resolveBinding(loadBindingConfig(), characterId, appId);
    push(configs.find(c => c.id === slot.sttConfigId));
    push(configs.find(c => c.id === slot.voiceConfigId));
    for (const config of configs) push(config);
    return ordered;
}

/** 第一条可用配置（老调用点沿用这个）。没有则返回 null。 */
export function resolveCloudSttConfig(characterId?: string, appId = "chat"): CloudSttConfig | null {
    return resolveCloudSttCandidates(characterId, appId)[0] ?? null;
}

export function isCallRecordingSupported(): boolean {
    return typeof navigator !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && typeof MediaRecorder !== "undefined";
}

export type ActiveCallRecording = {
    /** 松手：停止录音并返回音频（没录到内容返回 null）。 */
    stop: () => Promise<Blob | null>;
    /** 取消：丢弃已录内容，立即释放麦克风。 */
    cancel: () => void;
};

/** 按下开始录音。resolve 时麦克风已经在录；权限被拒等失败会 reject。 */
export async function startCallRecording(): Promise<ActiveCallRecording> {
    if (!isCallRecordingSupported()) throw new Error("当前环境不支持录音");

    let stream: MediaStream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
        // 保留真实错误名：NotAllowedError 是被拒/后台被禁，NotReadableError 是被别的
        // App 占用，NotFoundError 是根本没设备。统一写成「权限被拒绝」会一直误判方向。
        const name = (error as { name?: string } | null)?.name || "";
        console.error("[stt] getUserMedia failed", name, (error as Error | null)?.message);
        const reason = name === "NotAllowedError"
            ? "被系统或网页拒绝（设置里已允许的话，把 App 切到前台再试：悬浮/后台时安卓不允许开麦）"
            : name === "NotReadableError" || name === "TrackStartError"
                ? "正被别的应用占用（录音、通话、录屏类），关掉它们再试"
                : name === "NotFoundError" || name === "DevicesNotFoundError"
                    ? "没找到可用的麦克风"
                    : name === "SecurityError"
                        ? "页面不是安全环境，不放行麦克风"
                        : "录音设备启动失败";
        throw new Error(`麦克风不可用：${reason}${name ? `（${name}）` : ""}`);
    }

    // 优先 opus：体积小、转写接口普遍支持
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
        .find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
    let recorder: MediaRecorder;
    try {
        recorder = mime
            ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
            : new MediaRecorder(stream);
    } catch (error) {
        const name = (error as { name?: string } | null)?.name || "";
        console.error("[stt] MediaRecorder failed", name, (error as Error | null)?.message);
        try { stream.getTracks().forEach(track => track.stop()); } catch { /* ignore */ }
        throw new Error(`录音器启动失败（${name || "未知错误"}）`);
    }

    const chunks: Blob[] = [];
    let finished = false;
    let cancelled = false;
    let resolveStop: ((blob: Blob | null) => void) | null = null;

    const releaseMic = () => {
        try { stream.getTracks().forEach(track => track.stop()); } catch { /* ignore */ }
    };

    recorder.ondataavailable = event => {
        if (event.data && event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(maxTimer);
        releaseMic();
        if (cancelled) { resolveStop?.(null); return; }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        resolveStop?.(blob.size > 0 ? blob : null);
    };
    recorder.onerror = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(maxTimer);
        releaseMic();
        resolveStop?.(null);
    };

    const maxTimer = window.setTimeout(() => {
        try { recorder.stop(); } catch { /* ignore */ }
    }, MAX_RECORDING_MS);

    try { recorder.start(); } catch (error) {
        window.clearTimeout(maxTimer);
        releaseMic();
        throw error;
    }

    return {
        stop: () => new Promise<Blob | null>(resolve => {
            resolveStop = resolve;
            if (finished) { resolve(null); return; }
            try { recorder.stop(); } catch { recorder.onstop?.(new Event("stop") as never); }
        }),
        cancel: () => {
            cancelled = true;
            if (finished) return;
            try { recorder.stop(); } catch {
                finished = true;
                window.clearTimeout(maxTimer);
                releaseMic();
            }
        },
    };
}

/** 调 OpenAI 兼容 /audio/transcriptions 把录音转文字。 */
export async function transcribeAudioBlob(blob: Blob, config: CloudSttConfig, signal?: AbortSignal): Promise<string> {
    const type = (blob.type || "").toLowerCase();
    const ext = type.includes("mp4") ? "mp4"
        : type.includes("ogg") ? "ogg"
        : type.includes("wav") ? "wav"
        : "webm";
    const form = new FormData();
    form.set("model", config.model);
    form.set("file", blob, `speech.${ext}`);

    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    if (signal?.aborted) cancel();
    else signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);
    try {
        const res = await fetch(`${config.baseUrl}/audio/transcriptions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${config.apiKey}` },
            body: form,
            signal: controller.signal,
        });
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(`语音识别 API 错误 ${res.status}: ${text.slice(0, 200)}`);
        }
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("json")) {
            const data = await res.json() as { text?: unknown };
            return typeof data.text === "string" ? data.text.trim() : "";
        }
        // response_format=text 风格的中转直接回纯文本
        return (await res.text()).trim();
    } catch (e) {
        if (signal?.aborted) throw e;
        if (e instanceof DOMException && e.name === "AbortError") {
            throw new Error(`语音识别超时（超过 ${Math.round(TRANSCRIBE_TIMEOUT_MS / 1000)} 秒无响应）`);
        }
        throw e;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
    }
}
