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
    面前: "front", 正前: "front", 正面: "front",
    左耳: "left", 左边: "left", 左侧: "left",
    右耳: "right", 右边: "right", 右侧: "right",
    脑后: "behind", 身后: "behind", 背后: "behind", 后面: "behind",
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
export function takeRouteTag(text: string): { text: string; route: BinauralPlace[]; near: CallNearHint } {
    const m = text.match(ROUTE_TAG_RE);
    // 没写标记不代表角色不想控制方向：退一步从台词里的动作词读方位。
    if (!m) return { text, route: inferRouteFromText(text), near: null };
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
    const cleaned = (text.slice(0, m.index) + text.slice((m.index || 0) + m[0].length)).replace(/[ \t]{2,}/g, " ").trim();
    return { text: cleaned, route, near };
}

/**
 * 角色不一定写 @位置（老预设里那一条还只是「可选」），所以再从台词本身的
 * 动作词里读一遍方位：「我凑到你左耳边」「绕到你身后」「退到你面前」——
 * 只要话里真的有动作+方位，声音就真的换到那边。这是角色最自然的控制方式。
 * 只认「凑/贴/绕/走/移/转/到/在……的+方位」，不认光秃秃的「左边」
 * （「左边有点疼」这种不该把声音拽走）。
 */
const MOVE_TO_PLACE_RE = new RegExp(
    `(?:凑|贴|靠|绕|走|移|挪|转|滑|退|站|坐|蹲|趴|凑近|贴近)(?:近|到|向|过|回|了|来|去|在)*` +
    `(?:你|您)?的?(左耳|左边|左侧|右耳|右边|右侧|身后|背后|脑后|面前|跟前)`,
);

export function inferRouteFromText(text: string): BinauralPlace[] {
    const route: BinauralPlace[] = [];
    for (const m of text.matchAll(new RegExp(MOVE_TO_PLACE_RE.source, "g"))) {
        const w = m[1];
        const place: BinauralPlace = w.includes("左") ? "left"
            : w.includes("右") ? "right"
            : (w === "身后" || w === "背后" || w === "脑后") ? "behind"
            : "front";
        if (route[route.length - 1] !== place) route.push(place);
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
    const steps = 1 + Math.floor(Math.random() * 3);
    const plan: BinauralPlace[] = [start];
    for (let s = 1; s <= steps; s++) {
        const next = ORBIT[(((idx + dir * s) % 4) + 4) % 4];
        if (next !== plan[plan.length - 1]) plan.push(next);
    }
    return plan;
}

/**
 * 本句实际要走的路线：把「上一句的位置」接在当前路线前面，
 * 这样跨句也是滑过去的。返回的长度>=1。
 */
export function planCallRoute(route: BinauralPlace[]): BinauralPlace[] {
    let plan = route.filter((p, i) => route[i - 1] !== p);
    if (plan.length === 0) {
        // 没写标记：自动走一段。从上一句停的位置继续沿头绕 1~3 个点位，
        // 整场对话听下来人是持续在你身边转的，不会再钉在一只耳朵上。
        plan = walkFrom(_lastPlace ?? pickPlace());
    }
    // 接上上一句的位置：跨句也是滑过去的，不会“新句子又从头开始”
    if (_lastPlace && plan[0] !== _lastPlace) plan = [_lastPlace, ...plan];
    _lastPlace = plan[plan.length - 1];
    return plan;
}

/** 纯逻辑：把路线拆成「每一段从哪个通道淡到哪个通道」，方便单测 */
// 与服务端 HALF_TURN=6s（180°/6s）同口径：角速度 30°/s。
// 句子太短装不下就按剩余时长等比压缩；太长则走完到点停住（到达语义，不是匀速跑满）。
const ANGLE: Record<BinauralPlace, number> = { front: 0, left: 90, behind: 180, right: 270 };
const DEG_PER_SEC = 30;
function legSeconds(a: BinauralPlace, b: BinauralPlace) {
    let d = Math.abs(ANGLE[a] - ANGLE[b]) % 360;
    if (d > 180) d = 360 - d;                       // 走短的那一边
    return Math.max(0.6, d / DEG_PER_SEC);
}

export function routeSegments(plan: BinauralPlace[], dur: number) {
    const segs: { from: BinauralPlace; to: BinauralPlace; t0: number; t1: number }[] = [];
    if (plan.length === 0) return segs;
    const total = Math.max(0.05, dur);
    if (plan.length === 1) {
        segs.push({ from: plan[0], to: plan[0], t0: 0, t1: total });
        return segs;
    }
    const legs = [];
    let natural = 0;
    for (let i = 0; i < plan.length - 1; i++) {
        const s = legSeconds(plan[i], plan[i + 1]);
        legs.push(s);
        natural += s;
    }
    const scale = natural > total ? total / natural : 1;
    let t = 0;
    for (let i = 0; i < plan.length - 1; i++) {
        const span = Math.max(0.05, legs[i] * scale);
        segs.push({ from: plan[i], to: plan[i + 1], t0: t, t1: Math.min(total, t + span) });
        t += span;
    }
    return segs;
}

export type MorphChain = {
    input: AudioNode;
    output: AudioNode;
    /** 在 when 之后的 dur 秒内，沿 plan 走完并把远近收到 near */
    schedule: (plan: BinauralPlace[], near: CallNearHint, when: number, dur: number) => void;
    dispose: () => void;
};

/**
 * 每个位置离你多远，就给多大电平、压多少高频。
 * 四组 IR 导出时被归一成「同样响」，前后和距离感被抹平了，只剩左右——
 * 这就是「只能从左滑到右、没有远近」的根因。这里按真实距离（0.25/0.31/0.42m）
 * 分别给增益和低通，前面听着远一点、闷一点，耳朵边上最近最亮。
 */
const PLACE_GAIN: Record<BinauralPlace, number> = { left: 1, right: 1, behind: 0.84, front: 0.62 };
const PLACE_TONE: Record<BinauralPlace, number> = { left: 20000, right: 20000, behind: 9000, front: 5200 };
/** 留出 headroom，给后面的限幅器留余量，避免四路叠加过载（炸麦） */
const MASTER_BASE = 0.9;

/** 四组 IR 一次性铺好，每句只改增益——不需要重新解码或重建节点 */
export async function createMorphChain(ctx: AudioContext): Promise<MorphChain | null> {
    const irs = await Promise.all(ALL_PLACES.map((p) => loadHrir(ctx, p)));
    if (irs.some((ir) => !ir)) return null;
    const mono = ctx.createChannelMerger(1);
    const master = ctx.createGain();
    // 远近的「音色」：越远高频越少（空气吸收 + 房间吸收）
    const distanceFilter = ctx.createBiquadFilter();
    distanceFilter.type = "lowpass";
    distanceFilter.frequency.value = 20000;
    distanceFilter.Q.value = 0.707;
    // 限幅：四路卷积叠加 + 用户音量很容易冲过 0dB，过载就是听感上的「炸麦」
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 3;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.2;
    const gains = new Map<BinauralPlace, GainNode>();
    const nodes: AudioNode[] = [mono, master, distanceFilter, limiter];
    ALL_PLACES.forEach((place, i) => {
        const ir = irs[i] as Ir;
        const cl = ctx.createConvolver();
        cl.normalize = false;                       // 同 createBinauralChain：必须赋值 buffer 前设
        cl.buffer = ir.l;
        const cr = ctx.createConvolver();
        cr.normalize = false;
        cr.buffer = ir.r;
        const merge = ctx.createChannelMerger(2);
        // 这一路自己的「距离音色」：越远越闷，前后不再是同一个响度
        const tone = ctx.createBiquadFilter();
        tone.type = "lowpass";
        tone.frequency.value = PLACE_TONE[place];
        tone.Q.value = 0.707;
        const g = ctx.createGain();
        g.gain.value = 0;
        mono.connect(cl);
        mono.connect(cr);
        cl.connect(merge, 0, 0);
        cr.connect(merge, 0, 1);
        merge.connect(tone);
        tone.connect(g);
        g.connect(master);
        gains.set(place, g);
        nodes.push(cl, cr, merge, tone, g);
    });
    master.gain.value = MASTER_BASE;
    master.connect(distanceFilter);
    distanceFilter.connect(limiter);
    return {
        input: mono,
        output: limiter,
        dispose: () => { for (const n of nodes) { try { n.disconnect(); } catch {} } },
        schedule: (plan, near, when, dur) => {
            if (!plan.length) return;
            const now = Math.max(when, ctx.currentTime);
            // 起点先归零，避免上一句残留的增益叠上去
            for (const [, g] of gains) g.gain.setValueAtTime(0, now);
            const head = gains.get(plan[0]);
            if (head) head.gain.setValueAtTime(PLACE_GAIN[plan[0]], now);
            for (const seg of routeSegments(plan, dur)) {
                const a = gains.get(seg.from);
                const b = gains.get(seg.to);
                if (!a || !b) continue;
                if (seg.from === seg.to) continue;
                const span = Math.max(0.05, seg.t1 - seg.t0);
                const steps = Math.min(80, Math.max(6, Math.round(span / 0.05)));
                for (let s = 1; s <= steps; s++) {
                    const x = s / steps;
                    // 缓入缓出+等功率：sqrt(x) 在端点导数为无穷，到点那一下会“扇”一下；
                    // smoothstep 让声音在每个位置上停稳再走，听感才是人真的绕过去。
                    const e = x * x * (3 - 2 * x);
                    const t = now + seg.t0 + span * x;
                    // 目标电平按目标位置自己的距离算，走过去的同时也在靠近/远离
                    a.gain.linearRampToValueAtTime(PLACE_GAIN[seg.from] * Math.cos(e * Math.PI / 2), t);
                    b.gain.linearRampToValueAtTime(PLACE_GAIN[seg.to] * Math.sin(e * Math.PI / 2), t);
                }
            }
            // 远近：电平 + 高频一起收，才像「真的退远了」；只改音量会像拧旋钮
            const span = Math.min(1.2, Math.max(0.35, dur * 0.35));
            master.gain.setValueAtTime(MASTER_BASE, now);
            distanceFilter.frequency.setValueAtTime(20000, now);
            if (near === "near") {
                master.gain.linearRampToValueAtTime(MASTER_BASE * 1.12, now + span);
                distanceFilter.frequency.linearRampToValueAtTime(18000, now + span);
            } else if (near === "far") {
                master.gain.linearRampToValueAtTime(MASTER_BASE * 0.48, now + span);
                distanceFilter.frequency.linearRampToValueAtTime(3200, now + span);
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
    const convL = ctx.createConvolver();
    // 顺序要紧：normalize 必须在 buffer 赋值前设，否则不生效——默认 true 会
    // 按 IR 能量归一，实测把音量削掉三十多 dB（声音几乎没了）。
    convL.normalize = false;
    convL.buffer = ir.l;
    const convR = ctx.createConvolver();
    convR.normalize = false;
    convR.buffer = ir.r;
    const out = ctx.createChannelMerger(2);
    mono.connect(convL);
    mono.connect(convR);
    convL.connect(out, 0, 0);
    convR.connect(out, 0, 1);
    return { input: mono, output: out };
}
