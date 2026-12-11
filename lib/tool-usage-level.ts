/**
 * 全局工具使用档位表（高 / 中 / 低）
 *
 * 只记「工具标识 → 档位」，工具本身的 name / description / 参数一个字都不动，
 * 因此不会和内置工具的文案合并逻辑打架，也不会因为某类工具字段不同而漏改。
 * 表里没记的，一律当「中」，与加这个功能之前的行为完全一致；清空表即全部恢复。
 */

import type { McpToolUsageLevel } from "./settings-types";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const TOOL_USAGE_LEVELS_KEY = "ai_phone_tool_usage_levels_v1";
registerKvMigration(TOOL_USAGE_LEVELS_KEY);

export type ToolUsageTable = Record<string, McpToolUsageLevel>;

const ALL_LEVELS: readonly McpToolUsageLevel[] = ["high", "normal", "low"];

let cachedTable: ToolUsageTable | null = null;

function normalizeTable(raw: unknown): ToolUsageTable {
    const out: ToolUsageTable = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!key) continue;
        if (typeof value !== "string") continue;
        if (!ALL_LEVELS.includes(value as McpToolUsageLevel)) continue;
        out[key] = value as McpToolUsageLevel;
    }
    return out;
}

export function loadToolUsageTable(): ToolUsageTable {
    if (cachedTable) return cachedTable;
    if (typeof window === "undefined") return {};
    try {
        const raw = kvGet(TOOL_USAGE_LEVELS_KEY);
        cachedTable = normalizeTable(raw ? JSON.parse(raw) : null);
    } catch {
        cachedTable = {};
    }
    return cachedTable;
}

export function saveToolUsageTable(table: ToolUsageTable): ToolUsageTable {
    const next = normalizeTable(table);
    cachedTable = next;
    if (typeof window !== "undefined") {
        kvSet(TOOL_USAGE_LEVELS_KEY, JSON.stringify(next));
    }
    return next;
}

export function getToolUsageLevel(key: string): McpToolUsageLevel {
    if (!key) return "normal";
    return loadToolUsageTable()[key] ?? "normal";
}

/** 设为「中」等于从表里删掉，不留垃圾数据 */
export function setToolUsageLevel(key: string, level: McpToolUsageLevel): ToolUsageTable {
    const next: ToolUsageTable = { ...loadToolUsageTable() };
    if (level === "normal") delete next[key];
    else next[key] = level;
    return saveToolUsageTable(next);
}

export function clearToolUsageLevels(): ToolUsageTable {
    return saveToolUsageTable({});
}

/**
 * 键格式：`${source}:${id}`
 * source 与 EnabledTool.source 一致：rest / rest_package / composite / composite_package /
 * mcp_server / internal / custom_app / custom_app_package。
 * MCP 子工具的档位存在它自己的记录里（usageLevel 字段），不走这张表。
 */
export function toolUsageKey(source: string, id: string): string {
    return `${source}:${id}`;
}
