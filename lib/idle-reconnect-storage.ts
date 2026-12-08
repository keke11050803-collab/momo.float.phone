// 冷场重连：用户超过 X 时间没有发消息时，角色主动发一次消息。
// 计时锚定"用户最后一条消息"；角色的重连消息不重置计时，用连发计数控制；
// 用户回复后计数清零，周期重新开始。每个角色一条规则。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const IDLE_RECONNECT_RULES_KEY = "ai_phone_idle_reconnect_rules_v1";
registerKvMigration(IDLE_RECONNECT_RULES_KEY);

/** 连发上限：用户不回复时最多主动发这么多次，回复后清零 */
export const IDLE_RECONNECT_MAX_CONSECUTIVE = 3;

export type IdleReconnectRule = {
    id: string;
    characterId: string;
    sessionId: string;
    /** 沉默阈值（分钟），1 分钟 ~ 72 小时。区间模式下等于 minIntervalMinutes */
    intervalMinutes: number;
    /** 自主区间最小值（分钟）。与 maxIntervalMinutes 同时存在时，每次到期会在这个区间内随机 */
    minIntervalMinutes?: number;
    /** 自主区间最大值（分钟） */
    maxIntervalMinutes?: number;
    /** 用户附加意图（可空） */
    intent: string;
    /** 自上次用户消息以来已连发次数 */
    consecutiveCount: number;
    /** 最多连发次数限制（默认 3） */
    maxConsecutive?: number;
    /** 上次触发时刻（毫秒） */
    lastFiredAt?: number;
    /** 本轮已抽定的间隔（分钟）。区间模式下抽一次就写回，
     * 保证“本地触发 / 离线预约 / 服务端续排”用的是同一个值，不会每次重抽。
     * 每轮真正发过一条后由 markIdleReconnectFired 清空。 */
    resolvedIntervalMinutes?: number;
    /** 当前这次主动生成被用户停止后，短时间内不再重试 */
    suppressedUntil?: number;
    createdAt: number;
};

function isRule(value: unknown): value is IdleReconnectRule {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<IdleReconnectRule>;
    return typeof item.id === "string"
        && typeof item.characterId === "string"
        && typeof item.sessionId === "string"
        && typeof item.intervalMinutes === "number"
        && typeof item.intent === "string"
        && typeof item.consecutiveCount === "number"
        && typeof item.createdAt === "number";
}

export function loadIdleReconnectRules(): IdleReconnectRule[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(IDLE_RECONNECT_RULES_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter(isRule) : [];
    } catch {
        return [];
    }
}

function saveRules(rules: IdleReconnectRule[]): void {
    if (typeof window === "undefined") return;
    kvSet(IDLE_RECONNECT_RULES_KEY, JSON.stringify(rules.slice(0, 100)));
}

/**
 * 取本次静默/追发的间隔（毫秒）。
 * 配了自主区间（min/max 同时存在且 max > min）时，每次到期都重新随机一个值，
 * 这样“AI 自己挑时间”才是真的；否则退回固定 intervalMinutes。
 *
 * 注意：本地触发（follow-up-service）和离线预约（push-bailout-client）必须共用这一份，
 * 否则两端算出的到期时刻会不一致，出现“预约时间和本地到期时间打架”。
 */
export function resolveIdleIntervalMs(rule: Pick<IdleReconnectRule, "intervalMinutes" | "minIntervalMinutes" | "maxIntervalMinutes">, sticky?: number): number {
    if (typeof sticky === "number" && Number.isFinite(sticky) && sticky > 0) {
        return Math.max(60_000, Math.round(sticky) * 60_000);
    }
    const min = rule.minIntervalMinutes;
    const max = rule.maxIntervalMinutes;
    if (typeof min === "number" && typeof max === "number"
        && Number.isFinite(min) && Number.isFinite(max)
        && max > min && min > 0) {
        const picked = min + Math.random() * (max - min);
        return Math.max(60_000, Math.round(picked) * 60_000);
    }
    return Math.max(1, rule.intervalMinutes) * 60_000;
}

/** 每角色一条：同角色再建即替换。 */
export function upsertIdleReconnectRule(rule: IdleReconnectRule): void {
    const rest = loadIdleReconnectRules().filter(item => item.characterId !== rule.characterId);
    saveRules([...rest, rule]);
}

export function removeIdleReconnectRule(id: string): void {
    saveRules(loadIdleReconnectRules().filter(item => item.id !== id));
}

/** 记一次触发（本地触发或服务端触发回端合并时都调用）。 */
export function markIdleReconnectFired(id: string, firedAtMs: number): void {
    const rules = loadIdleReconnectRules();
    const rule = rules.find(item => item.id === id);
    if (!rule) return;
    if (!rule.lastFiredAt || firedAtMs > rule.lastFiredAt) {
        rule.lastFiredAt = firedAtMs;
        const maxLimit = rule.maxConsecutive ?? IDLE_RECONNECT_MAX_CONSECUTIVE;
        rule.consecutiveCount = Math.min(maxLimit, rule.consecutiveCount + 1);
        // 发过一条就算这一轮结束，下一轮重新抽区间
        rule.resolvedIntervalMinutes = undefined;
        saveRules(rules);
    }
}

/**
 * 抽定本轮间隔并写回规则；已抽过则直接返回旧值。
 * 本地触发与离线预约都通过它取间隔，保证两端算出的到期时刻一致。
 */
export function ensureIdleIntervalMinutes(rule: IdleReconnectRule): number {
    if (typeof rule.resolvedIntervalMinutes === "number" && rule.resolvedIntervalMinutes > 0) {
        return rule.resolvedIntervalMinutes;
    }
    const minutes = Math.max(1, Math.round(resolveIdleIntervalMs(rule) / 60_000));
    const rules = loadIdleReconnectRules();
    const stored = rules.find(item => item.id === rule.id);
    if (stored) {
        stored.resolvedIntervalMinutes = minutes;
        saveRules(rules);
    }
    rule.resolvedIntervalMinutes = minutes;
    return minutes;
}

/** 用户停止了当前这次冷场生成：不计入连发，只推迟下一次尝试。 */
export function suppressIdleReconnectUntil(id: string, untilMs: number): IdleReconnectRule | null {
    const rules = loadIdleReconnectRules();
    const rule = rules.find(item => item.id === id);
    if (!rule) return null;
    rule.suppressedUntil = Math.max(rule.suppressedUntil ?? 0, untilMs);
    saveRules(rules);
    return rule;
}

/** 用户在该会话发了消息：连发计数清零。返回被重置的规则（用于重挂预约）。 */
export function resetIdleReconnectForSession(sessionId: string): IdleReconnectRule | null {
    const rules = loadIdleReconnectRules();
    const rule = rules.find(item => item.sessionId === sessionId);
    if (!rule) return null;
    if (rule.consecutiveCount !== 0) {
        rule.consecutiveCount = 0;
    }
    rule.suppressedUntil = undefined;
    // 用户回来了，下一轮重新抽时机
    rule.resolvedIntervalMinutes = undefined;
    saveRules(rules);
    return rule;
}
