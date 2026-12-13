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
// 首次渲染要等，但绝不能让用户干等：跨境链路晚高峰实测会到十几秒，
// 超时就直接放原音（下次再试，服务端有 sha256 缓存）。
const TIMEOUT_MS = 12000;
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

/** 声像标签。前四个是方位，后两个是远近，可以同时给（左耳 + 贴近）。 */
export type BinauralTag = "左耳" | "右耳" | "脑后" | "面前" | "贴近" | "退开";

const PLACE_TAGS: BinauralTag[] = ["左耳", "右耳", "脑后", "面前"];

/** 一个词提到的方位（左/右/后/前，含英文别名），认不出返回 null */
function placeOf(w: string): BinauralTag | null {
    if (/左|left/i.test(w)) return "左耳";
    if (/右|right/i.test(w)) return "右耳";
    if (/后|背|behind/i.test(w)) return "脑后";
    if (/前|正|face|front/i.test(w)) return "面前";
    return null;
}

// 「左耳→右耳」「从左耳慢慢绕到右耳」：一条语音从 A 走到 B（可以多段：A→B→C→D）。
// 写成路线而不是瞬间切过去——用户要的正是「左到右有过程」。
const MOVE_SPLIT = /→|->|—>|＞|>|绕到|滑到|移到|转到|走到|到/;

/**
 * 把角色写的那个词拆成服务端认识的 tag 数组。
 * “左耳贴近” → ["左耳", "贴近"]；“身后” → ["脑后"]；
 * “左耳→脑后→右耳” → ["左耳", "脑后", "右耳"]（顺序就是路线）；认不出就返空（=随机）。
 */
export function parsePlaces(word: string | undefined | null): BinauralTag[] {
    if (!word) return [];
    const w = word.trim();
    if (!w) return [];
    const parts = w.replace(/^从/, "").split(MOVE_SPLIT);
    if (parts.length > 1) {
        const seq: BinauralTag[] = [];
        for (const p of parts) {
            const place = placeOf(p);
            if (place) seq.push(place);
            if (/贴|近|close|near/i.test(p)) seq.push("贴近");
            else if (/退|远|远点|far|away/i.test(p)) seq.push("退开");
        }
        if (seq.filter((t) => PLACE_TAGS.includes(t)).length >= 2) return seq;
    }
    const tags: BinauralTag[] = [];
    // 先看远近，再把剩下的当方位，两样可以同时命中
    if (/贴|近|close|near/i.test(w)) tags.push("贴近");
    else if (/退|远|远点|far|away/i.test(w)) tags.push("退开");
    const p = placeOf(w);
    if (p) tags.push(p);
    return tags;
}

/** 标签 → 服务端的 cues。
 *  多个方位 = 一条路线（t/ f 都是「到那一刻走到那儿」）；f 是占整段语音的比例，
 *  客户端不知道时长也能均分；最后一个用 t:-1 表示「这一段结束时就到那儿」。
 *  贴近/退开 跟它前面那个方位同时到达，所以绕圈和远近可以叠着走。 */
function cuesOf(tags: BinauralTag[]): Record<string, unknown>[] {
    const places = tags.filter((t) => PLACE_TAGS.includes(t));
    if (places.length < 2) return tags.map((tag) => ({ t: 0, tag }));
    const last = places.length - 1;
    const out: Record<string, unknown>[] = [];
    let i = 0;
    for (const tag of tags) {
        const isPlace = PLACE_TAGS.includes(tag);
        if (isPlace) i += 1;
        const at = isPlace ? i - 1 : Math.max(0, i - 1);
        out.push(at === last ? { t: -1, tag } : { f: Number((at / last).toFixed(4)), tag });
    }
    return out;
}

/** 交给服务端渲染，成功返回可播的 object URL；任何异常都返回 null 让调用方回退原音频。 */
export async function binauralizeBlob(blob: Blob, tags?: BinauralTag[]): Promise<string | null> {
    if (!blob || blob.size < 512) return null;
    const buf = await blob.arrayBuffer();
    const hash = await digest(buf);
    // 位置要进缓存键：同一段音频在左耳和脑后是两个不同结果，混用会串味
    const tagKey = tags && tags.length ? tags.join("+") : "auto";
    const key = hash ? `${hash}:${tagKey}` : "";
    if (key) {
        const hit = _urls.get(key);
        if (hit) return hit;
    }

    const form = new FormData();
    form.append("audio", new Blob([buf], { type: blob.type || "application/octet-stream" }), "voice.bin");

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { ctrl.abort(); }, TIMEOUT_MS) : null;
    // 写了位置就固定在那儿；没写（随机）不传 cues，服务端自己走位
    const cues = tags && tags.length ? encodeURIComponent(JSON.stringify(cuesOf(tags))) : "";
    const url = `${ENDPOINT}?key=${ACCESS_KEY}${cues ? `&cues=${cues}` : ""}`;
    try {
        const res = await fetch(url, {
            method: "POST",
            body: form,
            signal: ctrl ? ctrl.signal : undefined,
        });
        if (!res.ok) return null;
        // 太长（>45s）服务端会回 JSON，表示这次跳过
        if (!(res.headers.get("content-type") || "").startsWith("audio/")) return null;
        const out = await res.blob();
        if (out.size < 1024) return null;
        const renderedUrl = URL.createObjectURL(out);
        remember(key, renderedUrl);
        return renderedUrl;
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** src 可以是 data: / blob: / https: —— 先取成 blob 再送渲染 */
export async function binauralizeSource(src: string, tags?: BinauralTag[]): Promise<string | null> {
    if (!src) return null;
    try {
        const res = await fetch(src);
        if (!res.ok) return null;
        return await binauralizeBlob(await res.blob(), tags);
    } catch {
        return null;
    }
}
