// 语音条「近场双耳」（Neumann KU100 假人头 HRIR）
//
// 为什么放服务端：浏览器做不出近场 HRIR——PannerNode 只有音量与延时，出不来真人
// 头/耳廓的梳状滤波。所以把整段语音 POST 到自家 VPS，用 KU100 实测 HRIR 渲染，
// 拿回 AAC 双声道。同一段音频第二次播走缓存（服务端 sha256、客户端内存 Map）。
//
// 只服务「语音条朗读」。实时通话（voice / video / group）走的是另一条链路，
// 不接这里，避免给通话加 1–2 秒的前置等待。

const ENDPOINT = "https://050803.best/k-d187249d51a1c8eae7dfe3f3216687b7/ear/binaural";
// 与留言机收件箱分开的一把钥匙：网页里必然可见，泄露也碰不到录音
const ACCESS_KEY = "2f438bb630a7cd1af179fa604962df1d";
const TIMEOUT_MS = 20000;
const MAX_CACHE = 6;

export const BINAURAL_FLAG = "ai_phone_binaural_v1";

export function isBinauralEnabled(): boolean {
    try {
        return window.localStorage.getItem(BINAURAL_FLAG) === "1";
    } catch {
        return false;
    }
}

export function setBinauralEnabled(on: boolean): void {
    try {
        window.localStorage.setItem(BINAURAL_FLAG, on ? "1" : "0");
    } catch {
        /* 隐私模式写不了就算了，本次会话仍按内存值走 */
    }
    try {
        window.dispatchEvent(new CustomEvent("binaural-flag-change", { detail: on }));
    } catch {
        /* ignore */
    }
}

// 已渲染过的音频：key = 原文 sha256，value = object URL
const _urls = new Map<string, string>();

function remember(key: string, url: string): void {
    if (!key) return;
    _urls.set(key, url);
    while (_urls.size > MAX_CACHE) {
        const oldest = _urls.keys().next().value as string | undefined;
        if (!oldest) break;
        const dead = _urls.get(oldest);
        _urls.delete(oldest);
        if (dead) {
            try { URL.revokeObjectURL(dead); } catch { /* ignore */ }
        }
    }
}

async function digest(buf: ArrayBuffer): Promise<string> {
    try {
        const h = await crypto.subtle.digest("SHA-256", buf);
        return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
        return "";
    }
}

/** 交给服务端渲染，成功返回可播的 object URL；任何异常都返回 null 让调用方回退原音频。 */
export async function binauralizeBlob(blob: Blob): Promise<string | null> {
    if (!blob || blob.size < 512) return null;
    const buf = await blob.arrayBuffer();
    const key = await digest(buf);
    if (key) {
        const hit = _urls.get(key);
        if (hit) return hit;
    }

    const form = new FormData();
    form.append("audio", new Blob([buf], { type: blob.type || "application/octet-stream" }), "voice.bin");

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { ctrl.abort(); }, TIMEOUT_MS) : null;
    try {
        const res = await fetch(`${ENDPOINT}?key=${ACCESS_KEY}`, {
            method: "POST",
            body: form,
            signal: ctrl ? ctrl.signal : undefined,
        });
        if (!res.ok) return null;
        // 太长（>45s）服务端会回 JSON，表示这次跳过
        if (!(res.headers.get("content-type") || "").startsWith("audio/")) return null;
        const out = await res.blob();
        if (out.size < 1024) return null;
        const url = URL.createObjectURL(out);
        remember(key, url);
        return url;
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** src 可以是 data: / blob: / https: —— 先取成 blob 再送渲染 */
export async function binauralizeSource(src: string): Promise<string | null> {
    if (!src) return null;
    try {
        const res = await fetch(src);
        if (!res.ok) return null;
        return await binauralizeBlob(await res.blob());
    } catch {
        return null;
    }
}
