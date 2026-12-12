// 通话用的「本地双耳」：KU100 近场 HRIR（48kHz / 128 tap / 16bit），
// 用 ConvolverNode 在手机上实时卷积。效果与服务端 /ear/binaural 同源，
// 但零延迟、不上传，适合一句接一句的通话。
//
// 四组 IR 来自 /opt/myapp/binaural/hrir/ku100_nearfield_circ360.npz，由 export_places.py 抽：
// 方位取最近整数角、距离线性插值、乘 GAINS[距离档]，再对左右耳「联合」归一
// （一个系数同时乘两耳，保住 ILD/ITD），峰值压到 0.92 以内。
//   左耳  90° / 0.25m   ILD +22.1dB  ITD +0.85ms
//   右耳 270° / 0.25m   ILD -22.5dB  ITD -0.83ms
//   脑后 180° / 0.31m   ILD  -0.1dB  （左右难分，只有「在背后」的高低频变化）
//   面前   0° / 0.42m   ILD  -0.2dB  （ITD=0、ILD=0，只有头外化，没有左右）
//
// 只有戴耳机才成立；外放会变糊。

import { HRIR360, MIX_NORM } from "./binaural-hrir360";

export type BinauralPlace = "left" | "right" | "behind" | "front";

/** 每侧一条 300 字节 WAV（16bit/48k/128tap），能量归一后两耳合计 2.0 */
const IR_SRC: Record<BinauralPlace, { l: string; r: string }> = {
    left: {
        l:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAABACAAy/99AKIB0/1OBGL9VAGG/7n/ofv4Aijw" +
        "vzf/ZAkpugSw7qQikBWxzNLeHjrhM+7mKu/tEIECuvjc/Sr5gfgq/yj9ygg1A9vzcQCD/iruQQHUDDj7tPpNA+T8cQOLB5r6" +
        "BvzlA6T6I/1bCPwAwv5MA8L9O/4pDeEEF/Q4+poM8Q4WAkH6NvsJDTX59t5RANEQo/83+jT6//ke/QoEhfap+gwIEv5/AEUI" +
        "QQfwAOEAdgD5/UUGWgBL/ZAHBQJy+pX/cwQKAFn/igDv/ZUB9QJU/z4Aev/Y/Q4BxQG3/6r9IwBYAVT/Mf87APH//v/S/6j/" +
        "+f8TAAoA/v8AAAAA",
        r:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAAAAAAAAAD//wAAAAD7/wQA+v8JAP//AwD9/w0A" +
        "7/8RAB8AAAAZAOn/IwAHAPb/7/8ZADIADgANAA4AIQAEAOX/CQBHACYA8v8eAEIACADH/xcAYQAbAPL/YQC3AEAAOwC7Ac8C" +
        "dQKAAn4DSwT1AykERgW6BCUEeQSDA+4B4QDlADcBzwAbAND/wf9c/77/gwAVADj/Rv/D/6//kf/n////p/9Q/63/SABLAP3/" +
        "9/8xACAAFQBJAFwAKQDp//b/SgCDAIsAmwCwAIYAVQBVADcA7/+G/2D/kv+r/5v/wP/u/9P/tf/b//3/8f/n/+v/9//9////" +
        "AgADAAEAAAAAAAAA",
    },
    right: {
        l:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAAAAAAAAAD///3/AAD6/wEA/v8AAAIA/v8AAAYA" +
        "/v/7/yMAAAAcAPH//v8ZAPP/EAD+/ygAIQAAAPL/GQAaAAAADwAfACgABgAAABUAKwD+//P/MwBIABgAHwCAAJAAUAArAZgC" +
        "vgJiAtUCLARZBMADqAQRBTwEzwNBAwMC9gDJADIB+QAAAJn/z/8KAO7/CwAnAIf/N/+m/wwA1f+b/9D/1/+g/7n/LgBgABsA" +
        "1P8EAGIAWAAaACQANQADAOP/MgCHAHsASwBYALEAmwBLAEwANgDc/6H/m/+X/6b/tf/L/9n/y//L/+j////y/+z/9//8//7/" +
        "AAABAAEAAAAAAAAA",
        r:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAD3/z0AegCX/rIC3f6TAbAABP+aAG7/qf1WATr1" +
        "TRVYX2M9kRoO52b8fDIY9kPSe/J8OJQ5mO/W2fwMhAfA86cB4vkA+ET5ff4EB68EyP089RH2fABO/nj+QQTGA8f8WPvjAcoE" +
        "7gEk++/8WP+Z/n0FHgKXAIkBHP3FAOgJawL3+C/4igh9F9r8RPxw+wMB3AsS4l7sZBDKDLn/h+9V95EFQfyx9eT+YgQEBXsB" +
        "Y/1XCS8K8/xe/VsCpgNH/nsAzARbA6QBNPsx/ZsEYgJW/nL+lwCoAdQA9f+7/u7/8f8EAPMAbf9O/qMATQGu/x7/rv9ZAA4A" +
        "rv/U/woADgAAAAAA",
    },
    behind: {
        l:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAAAAAYAIwBTACQATgCcALz/fgBtAHEAAwCz/5EA" +
        "ZP89AI0Aef/sADcAQAIZAoQCGwTqAsAD/wRqCFUqYE1ROdIeqxn5G54G7/LUDGIQafc47Db3Nw0NDZ8HAv/98ib5xAK5BTkD" +
        "pf82/OH6f/x9AOEGqwFp9Uz1kP9WA40AjQNyAgD+1gBGA9YDHgVMAioB1QOmB0YHbQOoAhABLf+w/i7+aQG8AhD/R/sG/Yj/" +
        "hPww+v36mv7j/5/+Av9vA4QGhQGD/TcBpgKJ/6T/MgKwAJz+hv9OAMIAewBhAJkAwf8BABEBYwGlAP3/KAAlAAEA9P/o/+j/" +
        "7v/w//b///8AAAAA",
        r:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAAAAAgAIQAtAA4AlgBvAOv/jgATAFYALwAQADoA" +
        "m/9nALP/PQDuAO3/3gHJAacCSwNoA7EDXAPVCjAshknOOQohrBvyIcoO9fEG97IKoA4V9JXr4wLCDpYL6wDj+4f25vl5AxAA" +
        "BANfAUX54PkbAJ0DL/+u/jL70/hG/4UAXQPLBL4AFP3B/5EEFQOjA/8DRwGxA94HMQaTAmsCxAL1/D/6c/58BMIDeftM+d7+" +
        "4gDp+uD45v7hANX97v0vAqEFEAT3/3f/WAEnAan+Zv8iAfH/Dv+h/7UAbgA4AMUAaQA6AMkABQHOAJAAPQAFAAoA+P/l/+v/" +
        "9v/v//H//f8AAAAA",
    },
    front: {
        l:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAAEAAgADwAJAJoA5//F/7MBXP/G/7EAXgCW/3P/" +
        "gAHJ/pz/RQHQ/9oAaAFKAgICMQNnBLUAxxoZN9kpSS0fQ5ggY/SU/wgH3O4Q7Br8hBhBBxTr8QyqCcz57wG1BCj+T/YaAH4C" +
        "WwQp/Qb5twWf/DP6wQIbBHX9FvxZBOj+fQF2BUEBCAR5BCoFNgVzAscAbwGN/4T8xAB1Ahf/1fzU/4YAsfyu/EX/RwMB/4f9" +
        "9wGWAnMDAAFFAAwC2gCq/oT/jQIo/yr+bAFN/x3/CAF1AJj/GgBnAAIAhgAsABAAkgC9/7H/9f+i/+v/BgANAAEA8P8JAP3/" +
        "CwAAAP//AgAAAAAA",
        r:
        "UklGRiQBAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQABAAAEAAIAGQAgAJMA7f/H/6QBrf/Q/2MAnACx/1P/" +
        "YwFb/1j/KAEeAO8AkQFgAi4CPQOcBDYBUBi8Np8oAi27RbYpH/mb9pkIlfwP6vzsNRqzDYvw7wanAkH//QR4/tD/bvw9+n38" +
        "YgUkAxP4v//NAG37yv3TAVoB//9M/zf9FQMKBlMD6wMOBF0GAwQr/08DXAKm/Wn+HwHZAlT++/w0AC0A2fwy+SD/9QQa/2P9" +
        "TADNAdUDOgEHAJwBNwIL/wL+UQJvARf/NAB6/77/9ABVABQAfwDw/1n/fgAOAfH/wf8UAA4Ak/+k/xgA+P/1/93//v8SAP3/" +
        "CAAGAAQAAQAAAAAA",
    },
};

function b64ToBuffer(b64: string): ArrayBuffer {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
}

type Ir = { l: AudioBuffer; r: AudioBuffer };

// 按 AudioContext 分桶缓存：AudioBuffer 绑在创建它的 context 上，换 context 要重新解码。
const _cache = new WeakMap<BaseAudioContext, Map<BinauralPlace, Ir>>();
const _loading = new WeakMap<BaseAudioContext, Map<BinauralPlace, Promise<Ir | null>>>();

function bucket<T>(store: WeakMap<BaseAudioContext, Map<BinauralPlace, T>>, ctx: BaseAudioContext) {
    let m = store.get(ctx);
    if (!m) { m = new Map(); store.set(ctx, m); }
    return m;
}

function decode(ctx: AudioContext, b64: string): Promise<AudioBuffer> {
    return ctx.decodeAudioData(b64ToBuffer(b64));
}

/** 取（并缓存）某个位置的左右耳 IR；解码失败返回 null，调用方回落到普通单声道。 */
export function loadHrir(ctx: AudioContext, place: BinauralPlace = "front"): Promise<Ir | null> {
    const hit = bucket(_cache, ctx).get(place);
    if (hit) return Promise.resolve(hit);
    const pending = bucket(_loading, ctx).get(place);
    if (pending) return pending;
    const p = Promise.all([decode(ctx, IR_SRC[place].l), decode(ctx, IR_SRC[place].r)])
        .then(([l, r]) => {
            const ir: Ir = { l, r };
            bucket(_cache, ctx).set(place, ir);
            return ir;
        })
        .catch(() => null)
        .finally(() => {
            bucket(_loading, ctx).delete(place);
        });
    bucket(_loading, ctx).set(place, p);
    return p;
}

let _cursor: BinauralPlace = Math.random() < 0.5 ? "left" : "right";

/**
 * 每句话抽一个位置。大体贴在同一侧，偶尔换边、偶尔绕到脑后，
 * 避免「每句都瞬移」听上去像剪辑出错；也避免永远不动像固定音源。
 */
export function pickPlace(): BinauralPlace {
    const r = Math.random();
    if (r < 0.55) return _cursor;                       // 留在原地
    if (r < 0.85) {                                     // 换到另一只耳朵
        _cursor = _cursor === "left" ? "right" : "left";
        return _cursor;
    }
    return "behind";                                    // 临时绕到脑后，右侧不变，下一句回来
}

// ── 通话里的「走位」：四路卷积 + 增益交叉淡化 ────────────────────
// 通话不能上传渲染（零延迟），只有 4 组 IR。做法是把 4 组 IR 同时卷积，
// 用增益在相邻两点之间等功率淡入淡出——听上去就是声音慢慢从一边滑到另一边，
// 而不是「换一句换一个位置」的硬切。

export const ALL_PLACES: BinauralPlace[] = ["front", "left", "behind", "right"];

const PLACE_BY_WORD: Record<string, BinauralPlace> = {
    面前: "front", 正前: "front", 正面: "front", 跟前: "front", 前方: "front", 正前方: "front",
    左耳: "left", 左边: "left", 左侧: "left", 左手边: "left",
    右耳: "right", 右边: "right", 右侧: "right", 右手边: "right",
    脑后: "behind", 身后: "behind", 背后: "behind", 后面: "behind",
    后脑勺: "behind", 正后方: "behind",
};

const PLACE_WORDS = Object.keys(PLACE_BY_WORD).sort((a, b) => b.length - a.length).join("|");
const NEAR_WORDS = "贴近|靠近|凑近|挨近|耳边";
const FAR_WORDS = "退开|远离|飘远|拉远";
const ARROW = "→|-＞|->|—>|＞|>|绕到|滑到|移到|转到|走到|到";
// @面前贴近→左耳→右耳  （可以用全角＠；箭号前后空格随意）
const ROUTE_TAG_RE = new RegExp(
    `[@＠]\\s*((?:${PLACE_WORDS})(?:${NEAR_WORDS}|${FAR_WORDS})?` +
    `(?:\\s*(?:${ARROW})\\s*(?:${PLACE_WORDS})(?:${NEAR_WORDS}|${FAR_WORDS})?)*)`,
);
const TOKEN_RE = new RegExp(`(${PLACE_WORDS})|(${NEAR_WORDS})|(${FAR_WORDS})`, "g");

export type CallNearHint = "near" | "far" | null;

/**
 * 从这句话里取出「@位置」走位标记，并从要朗读的文字里删掉——
 * 不然 TTS 会把「左耳右耳」也念出来，字幕里也会多一串符号。
 * 没写标记就返回空路线（=沿用老的随机贴耳）。
 */
/**
 * 没写 @标记 时，从台词本身判断远近。
 * 「贴到你耳边」「凑近一点」「在我耳边说」这种句子以前完全没人读，
 * 于是贴耳效果从来没触发过——用户听到的就是「没有贴耳的声音」。
 */
const NEAR_TEXT_RE = /(?:耳边|耳畔|贴着|凑近|靠近|挨近|低语|耳语|气声|悄悄话)/;
const FAR_TEXT_RE = /(?:退开|退远|离远|拉开|远远地|远远的|老远)/;

export function inferNearFromText(text: string): CallNearHint {
    if (FAR_TEXT_RE.test(text)) return "far";
    if (NEAR_TEXT_RE.test(text)) return "near";
    return null;
}

/** 试听用：把「上一句停在哪儿」清掉，让下一句直接从指定方位开始 */
export function resetCallRoute() {
    _lastPlace = null;
    _pinned = null;
    _pinLeft = 0;
}

export function takeRouteTag(text: string): { text: string; route: BinauralPlace[]; near: CallNearHint } {
    const m = text.match(ROUTE_TAG_RE);
    // 没写标记不代表角色不想控制方向：退一步从台词里的动作词读方位。
    if (!m) return { text, route: inferRouteFromText(text), near: inferNearFromText(text) };
    const route: BinauralPlace[] = [];
    let near: CallNearHint = null;
    for (const tok of m[1].match(TOKEN_RE) || []) {
        const place = PLACE_BY_WORD[tok];
        if (place) {
            if (route[route.length - 1] !== place) route.push(place);
        } else if (tok) {
            near = FAR_WORDS.split("|").includes(tok) ? "far" : "near";
        }
    }
    if (!near) near = inferNearFromText(text);
    const cleaned = (text.slice(0, m.index) + text.slice((m.index || 0) + m[0].length)).replace(/[ \t]{2,}/g, " ").trim();
    return { text: cleaned, route, near };
}

/**
 * 角色不一定写 @位置（自带预设里那一条是「可选」，用户自己导入的角色卡里
 * 根本没有），所以再从台词本身的动作词里读一遍方位。
 *
 * 老版本只认「凑/贴/靠/绕/走/移/挪/转/滑/退/站/坐/蹲/趴」+ 方位，于是
 * 「我到你左边了」「我在你左边」「换到左边去」「往你右边挪了挪」全被漏掉；
 * 漏掉之后声音就停在上一句那一侧——用户听到的正是「说左边，声音跑右边」。
 *
 * 现在补三件事：
 *   1) 「到/在/来/去/往/向/朝/换/从」也算移动词（口语里最常用的就是这几个）；
 *   2) 动词和方位之间允许夹「着你/您的/过了」这类连接词；
 *   3) 「左边一点」「右边过去」这种方位在前、动作在后的说法也认。
 * 仍然不认同光秃秃的「左边」（「你左边那个人是谁」不该把声音拽走），
 * 方位后面跟的必须是明确的移动词或「一点/那边」。
 */
const PLACE_ALT = Object.keys(PLACE_BY_WORD)
    .sort((a, b) => b.length - a.length)
    .join("|");
const MOVE_VERB = "凑|贴|靠|绕|走|移|挪|转|滑|退|站|坐|蹲|趴|来|到|往|向|朝|去|换|从|扑|钻|爬|跟|偏|蹲到|凑到|贴到|走到|移到|挪到";
// 动词在前：我到你左边 / 坐到你左边 / 换到左边去 / 从你右边 / 来我左边
const MOVE_TO_PLACE_RE = new RegExp(
    `(?:${MOVE_VERB})(?:近|到|向|往|过|回|了|来|去|上|下|着|跟)*(?:你|您|我|咱)?的?(${PLACE_ALT})`,
    "g",
);
// 「在+人称+方位」：「我在你左边」——「在」不能当普通移动词，
// 否则「现在左边没人」也会把声音拽过去，所以单开一条，必须带人称。
const AT_PLACE_RE = new RegExp(`在(?:你|您|我|咱)的?(${PLACE_ALT})`, "g");
// 方位在前：左边一点 / 右边过去 / 左耳凑近
const PLACE_THEN_MOVE_RE = new RegExp(
    `(${PLACE_ALT})(?:一点|点儿|那边|这边|过去|过来|靠|凑|贴|挪|移|走|转|绕|退)`,
    "g",
);

function placeOfWord(w: string): BinauralPlace {
    return PLACE_BY_WORD[w]
        ?? (w.includes("左") ? "left" : w.includes("右") ? "right" : "front");
}

export function inferRouteFromText(text: string): BinauralPlace[] {
    const hits: { at: number; place: BinauralPlace }[] = [];
    for (const re of [MOVE_TO_PLACE_RE, AT_PLACE_RE, PLACE_THEN_MOVE_RE]) {
        for (const m of text.matchAll(re)) {
            if (!m[1]) continue;
            hits.push({ at: m.index ?? 0, place: placeOfWord(m[1]) });
        }
    }
    hits.sort((a, b) => a.at - b.at);
    const route: BinauralPlace[] = [];
    for (const h of hits) {
        if (route[route.length - 1] !== h.place) route.push(h.place);
        if (route.length >= 3) break;
    }
    return route;
}

/** 上一句停在哪儿——下一句要从这里接着走，不能又归零重来 */
let _lastPlace: BinauralPlace | null = null;

/** 顺时针一圈：正面 0° → 右 270° → 脑后 180° → 左 90° */
const ORBIT: BinauralPlace[] = ["front", "right", "behind", "left"];

/**
 * 没写 @位置 时，本句自己走一小段：从上一句停的地方接着走，
 * 顺时针或逆时针跨 1~3 个点位。
 * 以前这里回退成「单点」——每句都同一个位置，听上去就是死死粘在右边，
 * 这也是「立体人声只有右边一种、不绕」的真正原因。
 */
function walkFrom(start: BinauralPlace): BinauralPlace[] {
    const idx = Math.max(0, ORBIT.indexOf(start));
    const dir = Math.random() < 0.5 ? 1 : -1;
    const plan: BinauralPlace[] = [start];
    // 一次只挪一格：以前 1~3 格，短句里就能转半圈，听上去像风扇。
    const next = ORBIT[(((idx + dir) % 4) + 4) % 4];
    if (next !== start) plan.push(next);
    return plan;
}

/** 角色明确说了方位后，接下来几句钉在那儿，不再自己乱走 */
let _pinned: BinauralPlace | null = null;
let _pinLeft = 0;

/**
 * 本句实际要走的路线。
 * 硬规则：角色一旦说了方位，那就是命令 —— 本句必须落到那儿，
 * 而且之后几句原地待着，不允许“自动寻路”把它偷走。
 * 只有角色没指定的句子，才允许缓慢挪动（大多数句原地不动）。
 */
export function planCallRoute(route: BinauralPlace[]): BinauralPlace[] {
    const asked = route.filter((p, i) => route[i - 1] !== p);
    if (asked.length > 0) {
        _pinned = asked[asked.length - 1];
        _pinLeft = 4;
        let plan = asked;
        if (_lastPlace && plan[0] !== _lastPlace) plan = [_lastPlace, ...plan];
        _lastPlace = plan[plan.length - 1];
        return plan;
    }
    if (_pinned && _pinLeft > 0) {
        _pinLeft -= 1;
        const plan = _lastPlace && _lastPlace !== _pinned ? [_lastPlace, _pinned] : [_pinned];
        _lastPlace = _pinned;
        return plan;
    }
    _pinned = null;
    // 没写标记：大部分句子原地不动，偶尔挪一格，整场听下来是慢慢挪而不是画圈。
    const stay = !_lastPlace || Math.random() < 0.62;
    let plan = stay ? [_lastPlace ?? pickPlace()] : walkFrom(_lastPlace!).slice(-1);
    // 接上上一句的位置：跨句也是滑过去的，不会“新句子又从头开始”
    if (_lastPlace && plan[0] !== _lastPlace) plan = [_lastPlace, ...plan];
    _lastPlace = plan[plan.length - 1];
    return plan;
}

/** 纯逻辑：把路线拆成「每一段从哪个通道淡到哪个通道」，方便单测 */
// 与服务端 HALF_TURN=6s（180°/6s）同口径；但听感上 30°/s 仍然像风扇，
// 真实的人在你身边绕，一秒最多也就挪十几度。
const ANGLE: Record<BinauralPlace, number> = { front: 0, left: 90, behind: 180, right: 270 };
const DEG_PER_SEC = 18;

export function routeSegments(plan: BinauralPlace[], dur: number) {
    return angleSegments(plan.map((p) => ANGLE[p]), dur);
}

/**
 * 数值版分段：直接给角度（0–360，0 正前、90 左），不让调用方被四个名字卡住。
 * 试听面板拖到 37° 就走这条。
 */
export function angleSegments(angles: number[], dur: number) {
    const segs: { from: number; to: number; t0: number; t1: number }[] = [];
    if (angles.length === 0) return segs;
    const total = Math.max(0.05, dur);
    if (angles.length === 1) {
        segs.push({ from: angles[0], to: angles[0], t0: 0, t1: total });
        return segs;
    }
    const legs: number[] = [];
    let natural = 0;
    for (let i = 0; i < angles.length - 1; i++) {
        let d = Math.abs(angles[i] - angles[i + 1]) % 360;
        if (d > 180) d = 360 - d;                   // 走短的那一边
        const s = Math.max(1.4, d / DEG_PER_SEC);
        legs.push(s);
        natural += s;
    }
    const scale = natural > total ? total / natural : 1;
    let t = 0;
    for (let i = 0; i < angles.length - 1; i++) {
        const span = Math.max(0.05, legs[i] * scale);
        segs.push({ from: angles[i], to: angles[i + 1], t0: t, t1: Math.min(total, t + span) });
        t += span;
    }
    return segs;
}

export type MorphChain = {
    input: AudioNode;
    output: AudioNode;
    /** 在 when 之后的 dur 秒内，沿 route 走完并把远近收到 near。
     *  route 里既能放四个名字，也能直接放角度（0–360，0 正前、90 左）。 */
    schedule: (route: RouteStep[], near: CallNearHint, when: number, dur: number) => void;
    dispose: () => void;
};

export type RouteStep = BinauralPlace | number;

/**
 * 留出 headroom：24 组卷积同时铺着 + 用户音量滑块很容易冲过 0dB，
 * 用户实报的「炸麦」就是这个。先降总电平，再用后面的软限幅兜底。
 */
const MASTER_BASE = 0.72;

/**
 * 全向渲染：KU100 的 circ360 数据每 1° 都有，但手机端不能开 360 路卷积。
 * 这里每 15° 铺一格（24 格 = 一圈），任意角度落到相邻两格之间时按等功率
 * 混合两格——于是「声音在哪个角度」是连续的，而不是只有四个固定点位。
 */
const SLOT_DEG = 15;
const SLOT_N = HRIR360.length;

/** 「正后方」左右轮流偏 12°，让人耳把 180° 判成「背后偏左 / 背后偏右」 */
let _backPanSign = 1;

/**
 * 语义位置 → 角度（KU100 约定：0° 正前、90° 左、180° 后、270° 右）。
 * 只有四个名字，但渲染是连续角度，路线中间会真的经过 30°、45°、120°……
 */
function angleOf(p: BinauralPlace): number {
    if (p === "behind") {
        _backPanSign = -_backPanSign;
        return 180 + 12 * _backPanSign;
    }
    return ANGLE[p];
}

/** route 里混着名字和角度时，统一换成角度（名字走 angleOf，带背后抖动） */
function toAngle(x: RouteStep): number {
    return typeof x === "number" ? x : angleOf(x);
}

/** 角度回到最接近的四个名字：只在降级路径（单点卷积）用得到 */
export function placeOfAngle(a: number): BinauralPlace {
    const n = ((a % 360) + 360) % 360;
    if (n < 45 || n >= 315) return "front";
    if (n < 135) return "left";
    if (n < 225) return "behind";
    return "right";
}

/**
 * 跨格混合的能量修正：等功率权重直接叠两条真实 HRIR，中间角度电平会跑（实测差 5dB）。
 * 表里存的是 f = 0.25 / 0.5 / 0.75 三个实测点，两端为 1，中间线性插值。
 */
function mixNorm(i0: number, f: number): number {
    if (f <= 0 || f >= 1) return 1;
    const c = MIX_NORM[i0];
    if (!c || c.length < 3) return 1;
    const knot = [1, c[0], c[1], c[2], 1];
    const x = f * 4;
    const k = Math.min(3, Math.floor(x));
    const t = x - k;
    return knot[k] + (knot[k + 1] - knot[k]) * t;
}

/**
 * tanh 软限幅。
 * 关键：WaveShaper 的输入域就是 [-1,1]，而这条链的实际峰值能到 2.6（满刻度语音 × 双耳 IR）。
 * 旧曲线在 ±1 处就是端点，超出部分被钳在半平线上——那就是削波，听感就是「炸 / 毛刺」。
 * 所以前面先进一个 1/SOFT_DRIVE 的衰减，把 ±3.2 塞进 [-1,1]；曲线斜率取 SOFT_DRIVE，
 * 小信号回到原电平（听得见），大峰则平滑压到 1.0 以内（不炸）。
 */
const SOFT_DRIVE = 3.2;
function makeSoftClipCurve(): Float32Array {
    const n = 2048;
    const curve = new Float32Array(n);
    const norm = Math.tanh(SOFT_DRIVE);
    for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.tanh(SOFT_DRIVE * x) / norm;
    }
    return curve;
}

/**
 * 从 base64 WAV 直接摊成 AudioBuffer（跳过 decodeAudioData）。
 * 24 个方位 × 2 耳 = 48 条，走 decodeAudioData 会连续 await 48 次，
 * 在安卓上首句会有几百毫秒的「没声音」；这里纯同步搬运，几毫秒完事。
 */
function decodeIr(ctx: AudioContext, b64: string): AudioBuffer {
    const bin = atob(b64);
    const n = (bin.length - 44) >> 1;
    const buf = ctx.createBuffer(1, n, 48000);
    const ch = buf.getChannelData(0);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const view = new DataView(bytes.buffer, 44, n * 2);
    for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
    return buf;
}

/** 24 路卷积一次性铺好，每句只改增益——不需要重新解码或重建节点 */
export async function createMorphChain(ctx: AudioContext): Promise<MorphChain | null> {
    let irs: { l: AudioBuffer; r: AudioBuffer }[];
    try {
        irs = HRIR360.map((e) => ({ l: decodeIr(ctx, e.l), r: decodeIr(ctx, e.r) }));
    } catch {
        return null;
    }
    if (irs.length !== SLOT_N || SLOT_N === 0) return null;

    const mono = ctx.createChannelMerger(1);
    const sum = ctx.createGain();               // 总电平（远近）
    const shadow = ctx.createStereoPanner();    // 贴耳时的头影：按方位把远耳压下去
    // 贴耳的「近讲」音色：低频胸腔共鸣 +3dB，齿音/气声 +2dB
    const proxBass = ctx.createBiquadFilter();
    proxBass.type = "lowshelf";
    proxBass.frequency.value = 190;
    proxBass.gain.value = 0;
    const proxAir = ctx.createBiquadFilter();
    proxAir.type = "highshelf";
    proxAir.frequency.value = 6200;
    proxAir.gain.value = 0;
    // 远近的「音色」：越远高频越少（空气吸收 + 房间吸收）
    const distanceFilter = ctx.createBiquadFilter();
    distanceFilter.type = "lowpass";
    distanceFilter.frequency.value = 20000;
    distanceFilter.Q.value = 0.707;
    // 阈值 -2dB/8:1：以前 -10dB/20:1 等于把每句压成同一个响度，
    // 「凑到耳边」和「站在旁边」听起来一样大——用户实报「没有贴耳的声音」。
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 4;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    const softClip = ctx.createWaveShaper();
    softClip.curve = makeSoftClipCurve();
    softClip.oversample = "2x";
    // 见 makeSoftClipCurve：先衰减 1/3.2 再进曲线，才不会在 ±1 处被钳死
    const preClip = ctx.createGain();
    preClip.gain.value = 1 / SOFT_DRIVE;

    const nodes: AudioNode[] = [mono, sum, shadow, proxBass, proxAir, distanceFilter, limiter, preClip, softClip];
    const slotGains: GainNode[] = [];
    for (const ir of irs) {
        const cl = ctx.createConvolver();
        cl.normalize = false;                   // 同 createBinauralChain：必须赋值 buffer 前设
        cl.buffer = ir.l;
        const cr = ctx.createConvolver();
        cr.normalize = false;
        cr.buffer = ir.r;
        const merge = ctx.createChannelMerger(2);
        const g = ctx.createGain();
        g.gain.value = 0;                       // 每句由 schedule 淡到目标权重
        mono.connect(cl);
        mono.connect(cr);
        cl.connect(merge, 0, 0);
        cr.connect(merge, 0, 1);
        merge.connect(g);
        g.connect(sum);
        slotGains.push(g);
        nodes.push(cl, cr, merge, g);
    }
    sum.gain.value = MASTER_BASE;
    sum.connect(shadow);
    shadow.connect(proxBass);
    proxBass.connect(proxAir);
    proxAir.connect(distanceFilter);
    distanceFilter.connect(limiter);
    limiter.connect(preClip);
    preClip.connect(softClip);

    return {
        input: mono,
        output: softClip,
        dispose: () => { for (const n of nodes) { try { n.disconnect(); } catch {} } },
        schedule: (route, near, when, dur) => {
            const angles = route.map(toAngle);
            if (!angles.length) return;
            const now = Math.max(when, ctx.currentTime);

            // 上一句的自动化全部清掉，否则残留的权重会和新的一句叠加
            for (const g of slotGains) {
                g.gain.cancelScheduledValues(0);
                g.gain.setValueAtTime(0, now);
            }

            let live = new Set<number>();
            // 把某个角度铺到 24 格里：落在哪两格之间就按等功率混这两格
            const put = (angle: number, t: number) => {
                const a = ((angle % 360) + 360) % 360;
                const i0 = Math.floor(a / SLOT_DEG) % SLOT_N;
                const i1 = (i0 + 1) % SLOT_N;
                const f = (a - i0 * SLOT_DEG) / SLOT_DEG;
                const c = mixNorm(i0, f);
                const w0 = Math.cos((f * Math.PI) / 2) * c;
                const w1 = Math.sin((f * Math.PI) / 2) * c;
                const instant = t <= now + 0.001;
                for (const idx of live) {
                    if (idx === i0 || idx === i1) continue;
                    const p = slotGains[idx].gain;
                    if (instant) p.setValueAtTime(0, t);
                    else p.linearRampToValueAtTime(0, t);
                }
                for (const [idx, w] of [[i0, w0], [i1, w1]] as [number, number][]) {
                    const p = slotGains[idx].gain;
                    if (instant) p.setValueAtTime(w, t);
                    else p.linearRampToValueAtTime(w, t);
                }
                live = new Set([i0, i1]);
            };

            // 起点就位，然后沿路线一段一段走过去（每段按 50ms 一格的密度铺权重）
            let prev = angles[0];
            put(prev, now);
            for (const seg of angleSegments(angles, dur)) {
                if (seg.from === seg.to) continue;
                const target = seg.to;
                // 走短的那一边：-180..180
                const delta = (((target - prev) % 360) + 540) % 360 - 180;
                const span = Math.max(0.05, seg.t1 - seg.t0);
                const steps = Math.min(120, Math.max(8, Math.round(span / 0.05)));
                for (let s = 1; s <= steps; s++) {
                    const x = s / steps;
                    const e = x * x * (3 - 2 * x);  // 缓入缓出，到点停稳再走
                    put(prev + delta * e, now + seg.t0 + span * x);
                }
                prev = target;
            }

            // 远近：电平 + 高频一起收，才像「真的退远了」；只改音量会像拧旋钮
            const span = Math.min(1.2, Math.max(0.35, dur * 0.35));
            sum.gain.cancelScheduledValues(now);
            sum.gain.setValueAtTime(MASTER_BASE, now);
            distanceFilter.frequency.cancelScheduledValues(now);
            distanceFilter.frequency.setValueAtTime(20000, now);
            proxBass.gain.cancelScheduledValues(now);
            proxBass.gain.setValueAtTime(proxBass.gain.value, now);
            proxAir.gain.cancelScheduledValues(now);
            proxAir.gain.setValueAtTime(proxAir.gain.value, now);
            // 头影：贴耳时按「声音在哪一侧」把另一只耳压下去
            const theta = (prev * Math.PI) / 180;
            shadow.pan.cancelScheduledValues(now);
            shadow.pan.setValueAtTime(shadow.pan.value, now);
            shadow.pan.linearRampToValueAtTime(
                near === "near" ? -0.72 * Math.sin(theta) : 0,
                now + span,
            );
            if (near === "near") {
                // 总电平只抬 1.2dB：抬多了直接炸（上次的教训），
                // 真正让它听成「贴耳」的是头影 -8dB + 近讲音色。
                sum.gain.linearRampToValueAtTime(MASTER_BASE * 1.12, now + span);
                distanceFilter.frequency.linearRampToValueAtTime(19000, now + span);
                proxBass.gain.linearRampToValueAtTime(3, now + span);
                proxAir.gain.linearRampToValueAtTime(2, now + span);
            } else if (near === "far") {
                sum.gain.linearRampToValueAtTime(MASTER_BASE * 0.5, now + span);
                distanceFilter.frequency.linearRampToValueAtTime(3200, now + span);
                proxBass.gain.linearRampToValueAtTime(0, now + span);
                proxAir.gain.linearRampToValueAtTime(-2, now + span);
            } else {
                proxBass.gain.linearRampToValueAtTime(0, now + span);
                proxAir.gain.linearRampToValueAtTime(0, now + span);
            }
        },
    };
}

export type BinauralChain = { input: AudioNode; output: AudioNode };

/**
 * 单声道输入 → 左右两路卷积 → 双声道输出。
 * 输入先下混成单声道（TTS 偶尔给立体声，两路卷积会变 4 声道）。
 */
export function createBinauralChain(ctx: AudioContext, ir: Ir): BinauralChain {
    const mono = ctx.createChannelMerger(1);
    // 降级路径也留头寸：IR 峰值增益约 1.75，不衰减的话满刻度语音直接硬削
    const trim = ctx.createGain();
    trim.gain.value = 0.5;
    const convL = ctx.createConvolver();
    // 顺序要紧：normalize 必须在 buffer 赋值前设，否则不生效——默认 true 会
    // 按 IR 能量归一，实测把音量削掉三十多 dB（声音几乎没了）。
    convL.normalize = false;
    convL.buffer = ir.l;
    const convR = ctx.createConvolver();
    convR.normalize = false;
    convR.buffer = ir.r;
    const out = ctx.createChannelMerger(2);
    mono.connect(trim);
    trim.connect(convL);
    trim.connect(convR);
    convL.connect(out, 0, 0);
    convR.connect(out, 0, 1);
    return { input: mono, output: out };
}
