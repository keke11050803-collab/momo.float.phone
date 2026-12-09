/**
 * 查手机里模型经常输出「今天 21:14」「昨晚 23:08」这种相对时间，
 * 直接 new Date() 会得到 NaN，导致排序沉底、原文当时间打印。
 * 这里统一把相对/半绝对的时间串换算成真实时间点。
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface ParsedFlexibleTime {
    date: Date;
    /** 是否来自相对词（今天/昨晚 等），用于判断可信度 */
    relative: boolean;
}

const RELATIVE_DAY_PREFIXES: Array<{ pattern: RegExp; offset: number }> = [
    { pattern: /^(大前天|前三日)/, offset: -3 },
    { pattern: /^(前天|前晚|前夜)/, offset: -2 },
    { pattern: /^(昨天|昨日|昨晚|昨儿|昨夜|昨晚上)/, offset: -1 },
    { pattern: /^(今天|今日|今晚|今早|今晨|今儿|今夜)/, offset: 0 },
];

const AGO_UNITS: Array<{ pattern: RegExp; unit: number }> = [
    { pattern: /^(\d+)\s*(秒|秒钟)\s*前$/, unit: 1000 },
    { pattern: /^(\d+)\s*(分钟|分)\s*前$/, unit: MINUTE },
    { pattern: /^(\d+)\s*(小时|钟头|个小时)\s*前$/, unit: HOUR },
    { pattern: /^(\d+)\s*天\s*前$/, unit: DAY },
    { pattern: /^(\d+)\s*(周|星期)\s*前$/, unit: 7 * DAY },
];

const NOW_WORDS = /^(刚刚|刚才|现在|此刻|目前|即 刻)$/;

const parseClock = (text: string): { hour: number; minute: number } | null => {
    // 支持 21:14 / 21：14 / 21点14分 / 21点
    const colon = text.match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
    if (colon) {
        const hour = Number(colon[1]);
        const minute = Number(colon[2]);
        if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) return { hour, minute };
        return null;
    }
    const cn = text.match(/(\d{1,2})\s*[点時时]\s*(?:(\d{1,2})\s*分?)?/);
    if (cn) {
        const hour = Number(cn[1]);
        const minute = cn[2] ? Number(cn[2]) : 0;
        if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) return { hour, minute };
    }
    return null;
};

const withClock = (base: Date, clock: { hour: number; minute: number }): Date => {
    const next = new Date(base.getTime());
    next.setHours(clock.hour, clock.minute, 0, 0);
    return next;
};

const addDays = (base: Date, days: number): Date => new Date(base.getTime() + days * DAY);

/** 不晚于锚点：越界的相对时间直接压到锚点。 */
const clampNotFuture = (date: Date, anchor: Date): Date =>
    date.getTime() > anchor.getTime() ? new Date(anchor.getTime()) : date;

/**
 * 尝试把任意时间串解析成 Date。解析不出来返回 null。
 * 只认「看起来像时间」的串，正文文本不会被误判。
 */
export function parseFlexibleTime(value: string | null | undefined, anchorInput?: string | Date): ParsedFlexibleTime | null {
    if (!value) return null;
    const raw = String(value).trim();
    if (!raw) return null;
    if (raw.length > 40) return null; // 明显不是时间标签

    const anchor = (() => {
        if (anchorInput instanceof Date && Number.isFinite(anchorInput.getTime())) return anchorInput;
        if (typeof anchorInput === "string" && anchorInput.trim()) {
            const d = new Date(anchorInput);
            if (Number.isFinite(d.getTime())) return d;
        }
        return new Date();
    })();

    if (NOW_WORDS.test(raw)) {
        return { date: new Date(anchor.getTime()), relative: true };
    }

    for (const rule of AGO_UNITS) {
        const m = raw.match(rule.pattern);
        if (m) {
            const amount = Number(m[1]);
            if (!Number.isFinite(amount)) continue;
            return { date: clampNotFuture(new Date(anchor.getTime() - amount * rule.unit), anchor), relative: true };
        }
    }

    // 相对日 + 时刻：今天 21:14 / 昨晚23:08
    for (const rule of RELATIVE_DAY_PREFIXES) {
        const m = raw.match(rule.pattern);
        if (!m) continue;
        const rest = raw.slice(m[0].length).replace(/^[\s,，、]*/, "");
        const clock = parseClock(rest);
        const day = addDays(anchor, rule.offset);
        if (clock) return { date: clampNotFuture(withClock(day, clock), anchor), relative: true };
        // 只有「昨天」没有时刻：当作当天中午，避免 0 点
        const noon = new Date(day.getTime());
        noon.setHours(12, 0, 0, 0);
        return { date: clampNotFuture(noon, anchor), relative: true };
    }

    // M月D日 HH:mm / M月D日
    const cnDate = raw.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
    if (cnDate) {
        const month = Number(cnDate[1]);
        const dayOfMonth = Number(cnDate[2]);
        if (month >= 1 && month <= 12 && dayOfMonth >= 1 && dayOfMonth <= 31) {
            const clock = parseClock(raw.slice(cnDate.index! + cnDate[0].length));
            const anchorYear = anchor.getFullYear();
            const candidates = [anchorYear, anchorYear - 1, anchorYear - 2].map(year => {
                const d = new Date(anchor.getTime());
                d.setFullYear(year, month - 1, dayOfMonth);
                d.setHours(clock?.hour ?? 12, clock?.minute ?? 0, 0, 0);
                return d;
            });
            const past = candidates.find(d => d.getTime() <= anchor.getTime());
            const chosen = past ?? candidates[0];
            if (Number.isFinite(chosen.getTime())) return { date: chosen, relative: false };
        }
    }

    // YYYY年M月D日
    const cnFull = raw.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/);
    if (cnFull) {
        const clock = parseClock(raw.slice(cnFull.index! + cnFull[0].length));
        const d = new Date(Number(cnFull[1]), Number(cnFull[2]) - 1, Number(cnFull[3]),
            clock?.hour ?? 12, clock?.minute ?? 0, 0, 0);
        if (Number.isFinite(d.getTime())) return { date: d, relative: false };
    }

    // 纯时刻（如 21:14 / 21点14分）：按锚点当天算，若比锚点还晚就当作前一天
    if (/^\d{1,2}\s*(?:[:：]\s*\d{1,2}|[点時时]\s*\d{0,2}\s*分?)$/.test(raw)) {
        const clock = parseClock(raw);
        if (clock) {
            const sameDay = withClock(anchor, clock);
            if (sameDay.getTime() <= anchor.getTime()) return { date: sameDay, relative: true };
            return { date: addDays(sameDay, -1), relative: true };
        }
    }

    // 标准日期串（ISO / YYYY-MM-DD HH:mm 等）
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(raw)) {
        const d = new Date(raw);
        if (Number.isFinite(d.getTime())) return { date: d, relative: false };
        // YYYY-MM-DD HH:mm 在部分环境不认，补个 T
        const patched = new Date(raw.replace(" ", "T"));
        if (Number.isFinite(patched.getTime())) return { date: patched, relative: false };
    }

    return null;
}

/** 解析成 ISO 串；解析不出来返回空串。 */
export function normalizeFlexibleTimeString(value: string | null | undefined, anchorInput?: string | Date): string {
    const parsed = parseFlexibleTime(value, anchorInput);
    return parsed ? parsed.date.toISOString() : "";
}

/** 解析成 YYYY-MM-DD HH:mm（本地时区），解析不出来返回空串。 */
export function formatFlexibleTimeAbsolute(value: string | null | undefined, anchorInput?: string | Date): string {
    const parsed = parseFlexibleTime(value, anchorInput);
    if (!parsed) return "";
    const d = parsed.date;
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
