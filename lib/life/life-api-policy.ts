/**
 * 生活现场「自动调用接口」的总闸门。
 *
 * 为什么要单独一个文件：
 * 生活现场有三条链路会自己去打模型——页面里的场景自主回合、后台的七日日程自动
 * 续排、服务端挂着的主动消息预约。三条链路分散在不同文件里，用户想「别让所有
 * 角色都烧我的接口」时没有一个统一的地方可以关。这里把总开关、三条子开关、
 * 按角色的白名单、按角色指定接口、最近调用记录都放一处，谁要调模型先来问一句。
 *
 * 存储：localStorage。策略键 life-api-policy-v1，日志键 life-api-call-log-v1。
 * 缺省全开——老数据升级上来行为完全不变，用户想省额度再逐条关。
 */
import { loadApiConfigs } from "@/lib/settings-storage";

/** 策略变更事件：设置面板写完后广播，生活现场据此停掉正在跑的定时器。 */
export const LIFE_API_POLICY_EVENT = "life-api-policy-updated";
const POLICY_KEY = "life-api-policy-v1";
const LOG_KEY = "life-api-call-log-v1";
const LOG_LIMIT = 20;

/** 三条自动链路。 */
export type LifeApiTaskKind = "scene" | "schedule" | "proactive";

export type LifeApiPolicyCharacter = {
    /** 允许这个角色的自动任务去调接口；缺省 true。 */
    auto: boolean;
    /** 这个角色自动任务用哪个 API 配置；空 = 跟随下面的默认接口。 */
    configId?: string;
};

export type LifeApiPolicy = {
    version: 1;
    /** 总开关：关掉之后三条自动链路全部不再自发请求。 */
    masterEnabled: boolean;
    /** 页面内场景自主回合（前台，每 2~4 分钟）。 */
    sceneAutonomy: boolean;
    /** 七日日程自动续排（后台，每 60 秒巡检）。 */
    scheduleRenewal: boolean;
    /** 后台主动消息预约（离线推送那条链）。 */
    proactiveMessages: boolean;
    /** 自动任务默认用哪个 API 配置；空 = 跟随配置绑定 / 全局默认。 */
    defaultConfigId?: string;
    characters: Record<string, LifeApiPolicyCharacter>;
};

export const DEFAULT_LIFE_API_POLICY: LifeApiPolicy = {
    version: 1,
    masterEnabled: true,
    sceneAutonomy: true,
    scheduleRenewal: true,
    proactiveMessages: true,
    characters: {},
};

function emptyPolicy(): LifeApiPolicy {
    return { ...DEFAULT_LIFE_API_POLICY, characters: {} };
}

function normalizePolicy(parsed: Partial<LifeApiPolicy> | null | undefined): LifeApiPolicy {
    const characters: Record<string, LifeApiPolicyCharacter> = {};
    const source = parsed?.characters;
    if (source && typeof source === "object") {
        for (const [id, value] of Object.entries(source)) {
            if (!id || !value || typeof value !== "object") continue;
            const row = value as LifeApiPolicyCharacter;
            const configId = typeof row.configId === "string" && row.configId.trim() ? row.configId.trim() : undefined;
            characters[id] = { auto: row.auto !== false, ...(configId ? { configId } : {}) };
        }
    }
    const defaultConfigId = typeof parsed?.defaultConfigId === "string" && parsed.defaultConfigId.trim()
        ? parsed.defaultConfigId.trim()
        : undefined;
    return {
        version: 1,
        masterEnabled: parsed?.masterEnabled !== false,
        sceneAutonomy: parsed?.sceneAutonomy !== false,
        scheduleRenewal: parsed?.scheduleRenewal !== false,
        proactiveMessages: parsed?.proactiveMessages !== false,
        ...(defaultConfigId ? { defaultConfigId } : {}),
        characters,
    };
}

export function loadLifeApiPolicy(): LifeApiPolicy {
    if (typeof window === "undefined") return emptyPolicy();
    try {
        const raw = window.localStorage.getItem(POLICY_KEY);
        if (!raw) return emptyPolicy();
        return normalizePolicy(JSON.parse(raw) as Partial<LifeApiPolicy>);
    } catch {
        return emptyPolicy();
    }
}

export function saveLifeApiPolicy(policy: LifeApiPolicy): void {
    if (typeof window === "undefined") return;
    const normalized = normalizePolicy(policy);
    try {
        window.localStorage.setItem(POLICY_KEY, JSON.stringify(normalized));
    } catch {
        /* 存不进去也不该让界面炸 */
    }
    try {
        window.dispatchEvent(new CustomEvent(LIFE_API_POLICY_EVENT, { detail: normalized }));
    } catch {
        /* best effort */
    }
}

/** 这个角色能不能被自动调度去请求模型。总开关关掉时一律 false。 */
export function isLifeAutoCharacterAllowed(policy: LifeApiPolicy, characterId?: string | null): boolean {
    if (!policy.masterEnabled) return false;
    if (!characterId) return true;
    return policy.characters[characterId]?.auto !== false;
}

/** 这条自动链路开没开。 */
export function isLifeAutoTaskEnabled(policy: LifeApiPolicy, task: LifeApiTaskKind): boolean {
    if (!policy.masterEnabled) return false;
    if (task === "scene") return policy.sceneAutonomy;
    if (task === "schedule") return policy.scheduleRenewal;
    return policy.proactiveMessages;
}

/**
 * 某个角色的自动任务该用哪个 API 配置。
 * 返回 undefined 表示「跟随配置绑定」，调用方不要把 undefined 当成错误。
 */
export function resolveLifeApiConfigId(policy: LifeApiPolicy, characterId?: string | null): string | undefined {
    const candidates = [
        characterId ? policy.characters[characterId]?.configId : undefined,
        policy.defaultConfigId,
    ];
    if (!candidates.some(Boolean)) return undefined;
    const configs = loadApiConfigs();
    for (const id of candidates) {
        if (id && configs.some(config => config.id === id)) return id;
    }
    // 指定的接口被删掉了：退回跟随绑定，避免自动任务整条报错停摆。
    return undefined;
}

export function describeLifeApiConfig(id?: string): string {
    if (!id) return "跟随配置绑定";
    const config = loadApiConfigs().find(item => item.id === id);
    if (!config) return "接口已删除";
    const name = config.name?.trim() || config.defaultModel || config.provider;
    return name + "（" + config.provider + "）";
}

export type LifeApiCallLogEntry = {
    at: string;
    task: LifeApiTaskKind;
    characterId?: string;
    characterName?: string;
    apiConfigId?: string;
    apiName?: string;
    detail?: string;
    ok?: boolean;
};

export function recordLifeApiCall(entry: Omit<LifeApiCallLogEntry, "at"> & { at?: string }): void {
    if (typeof window === "undefined") return;
    try {
        const row: LifeApiCallLogEntry = {
            ...entry,
            at: entry.at ?? new Date().toISOString(),
            apiName: entry.apiName ?? describeLifeApiConfig(entry.apiConfigId),
        };
        const next = [row, ...readLifeApiCallLog()].slice(0, LOG_LIMIT);
        window.localStorage.setItem(LOG_KEY, JSON.stringify(next));
    } catch {
        /* best effort */
    }
}

export function readLifeApiCallLog(): LifeApiCallLogEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = window.localStorage.getItem(LOG_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as LifeApiCallLogEntry[];
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(item => item && typeof item.at === "string" && typeof item.task === "string");
    } catch {
        return [];
    }
}

export function clearLifeApiCallLog(): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.removeItem(LOG_KEY);
    } catch {
        /* best effort */
    }
}

export const LIFE_API_TASK_LABELS: Record<LifeApiTaskKind, string> = {
    scene: "场景自主回合",
    schedule: "七日日程续排",
    proactive: "后台主动消息",
};
