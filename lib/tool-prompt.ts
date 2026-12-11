import type { EnabledTool } from "./tool-storage";
import type { McpToolUsageLevel } from "./settings-types";
import { getToolUsageLevel, toolUsageKey } from "./tool-usage-level";
import { MacroEngine, postProcessTrim } from "./macro-engine";

export type ToolSchemaFormatContext = {
    characterName?: string;
    userName?: string;
};

function expandToolMacros(text: string, context?: ToolSchemaFormatContext): string {
    if (!context) return text;
    const engine = new MacroEngine(context.characterName ?? "", context.userName ?? "用户");
    return postProcessTrim(engine.expand(text));
}

// ── 使用档位 ──────────────────────────────────
const USAGE_LEVEL_TAG: Record<McpToolUsageLevel, string> = {
    high: "【常用 · 主动用】",
    normal: "",
    low: "【备用 · 非必要不用】",
};

function toolUsageLevel(tool: EnabledTool): McpToolUsageLevel {
    return getToolUsageLevel(toolUsageKey(tool.source, tool.sourceId));
}

function levelTag(level: McpToolUsageLevel): string {
    return USAGE_LEVEL_TAG[level];
}

/** 低档只留一句短描述，省上下文；中/高原样返回 */
function levelDescription(description: string, level: McpToolUsageLevel, max = 50): string {
    if (level !== "low" || !description) return description;
    const trimmed = description.trim();
    return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

function formatToolListLine(tool: EnabledTool): string {
    const level = toolUsageLevel(tool);
    const tag = levelTag(level);
    return `${tag}${tool.name}: ${levelDescription(tool.description, level, 40)}`;
}

/**
 * Format enabled tools as compact list (name + description only, no params).
 * Returns empty string if no tools (TRIM removes the line).
 */
export function formatToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(formatToolListLine).join("\n");
    const tierNote = tools.some(t => toolUsageLevel(t) !== "normal")
        ? "标【常用 · 主动用】的动作遇到相关场景就主动用，别等用户开口；标【备用 · 非必要不用】的只在明确需要时用。"
        : null;

    const lines: string[] = [
        "<available_actions>",
        "下面是系统可自动处理的动作类别，只在需要时按格式输出动作指令，不需要时正常聊天即可：",
    ];
    if (tierNote) lines.push(tierNote);
    lines.push(
        "",
        toolList,
        "",
        "使用步骤：",
        "1. 需要系统处理某个动作类别时，先用 [获取指令:动作类别名] 获取可执行动作格式。",
        "2. 获取指令后，用 [执行动作:动作名(参数JSON)] 输出动作指令；不要编造动作，不需要动作时正常聊天即可。*如果上下文中已经获取过某个指令，则不要重复获取，需要时，直接执行前面获取过的指令即可*",
        "",
        "</available_actions>",
    );
    return lines.join("\n");
}


/**
 * Format enabled tools for GROUP CHAT — includes actor name prefix in format.
 */
export function formatGroupToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(formatToolListLine).join("\n");
    const tierNote = tools.some(t => toolUsageLevel(t) !== "normal")
        ? "标【常用 · 主动用】的动作遇到相关场景就主动用，别等用户开口；标【备用 · 非必要不用】的只在明确需要时用。"
        : null;

    const lines: string[] = [
        "<available_actions>",
        "下面是系统可自动处理的动作类别，只在需要时按格式输出动作指令，不需要时正常聊天即可：",
    ];
    if (tierNote) lines.push(tierNote);
    lines.push(
        "",
        toolList,
        "",
        "使用步骤：",
        '1. 需要系统处理某个动作类别时，先用 ["角色名"获取指令:动作类别名] 获取可执行动作格式。',
        '2. 获取指令后，用 ["角色名"执行动作:动作名(参数JSON)] 输出动作指令；必须用引号标注是哪个角色在执行动作，同一次回复中只能有一个角色执行动作。不要编造动作，不需要动作时正常聊天即可。*如果上下文中已经获取过某个指令，则不要重复获取，需要时，直接执行前面获取过的指令即可*',
        "",
        "</available_actions>",
    );
    return lines.join("\n");
}


/**
 * Format a single action's parameter schema for the "获取指令" response.
 */
export function formatToolSchema(tool: EnabledTool, context?: ToolSchemaFormatContext): string {
    if (tool.usageGuide) {
        const guide = expandToolMacros(tool.usageGuide, context);
        const tag = levelTag(toolUsageLevel(tool));
        return tag ? `${tag}\n${guide}` : guide;
    }

    if (tool.source === "rest_package") {
        const lines: string[] = [];
        lines.push(`${levelTag(toolUsageLevel(tool))}REST 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.restTools || tool.restTools.length === 0) {
            lines.push("这个套件里没有已启用的 REST 子工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出套件名称本身。");
        for (const restTool of tool.restTools) {
            const childLevel = getToolUsageLevel(toolUsageKey("rest", restTool.id));
            const childTag = levelTag(childLevel);
            lines.push("");
            if (childTag) lines.push(childTag);
            lines.push(`动作：${restTool.name}`);
            if (restTool.description) lines.push(`描述：${levelDescription(restTool.description, childLevel)}`);
            try {
                const schema = JSON.parse(restTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("参数：");
                    for (const [key, val] of entries) {
                        const v = val as Record<string, unknown>;
                        const type = (v.type as string) || "string";
                        const desc = childLevel === "low" ? "" : ((v.description as string) || "");
                        lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出 REST 工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "composite_package") {
        const lines: string[] = [];
        lines.push(`${levelTag(toolUsageLevel(tool))}组合工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.compositeTools || tool.compositeTools.length === 0) {
            lines.push("这个套件里没有已启用的组合工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体组合工具如下。执行时必须使用具体组合工具名，不要输出套件名称本身。");
        for (const compositeTool of tool.compositeTools) {
            const childLevel = getToolUsageLevel(toolUsageKey("composite", compositeTool.id));
            const childTag = levelTag(childLevel);
            lines.push("");
            if (childTag) lines.push(childTag);
            lines.push(`动作：${compositeTool.name}`);
            if (compositeTool.description) lines.push(`描述：${levelDescription(compositeTool.description, childLevel)}`);
            try {
                const schema = JSON.parse(compositeTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("参数：");
                    for (const [key, val] of entries) {
                        const v = val as Record<string, unknown>;
                        const type = (v.type as string) || "string";
                        const desc = childLevel === "low" ? "" : ((v.description as string) || "");
                        lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体组合工具，并使用格式：",
            "[执行动作:具体组合工具名({参数JSON})]",
            "禁止输出组合工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "mcp_server") {
        const lines: string[] = [];
        lines.push(`${levelTag(toolUsageLevel(tool))}MCP：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.mcpTools || tool.mcpTools.length === 0) {
            lines.push("这个 MCP 当前没有可用的具体动作：可能还没点过「发现工具」，也可能子工具都被关掉了。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出 MCP 名称本身。");
        lines.push("标【常用】的遇到相关场景就主动用，别等用户开口；标【备用】的只在明确需要时用。");
        for (const mcpTool of tool.mcpTools) {
            const level = mcpTool.usageLevel ?? "normal";
            lines.push("");
            if (level === "high") lines.push("【常用 · 主动用】");
            else if (level === "low") lines.push("【备用 · 非必要不用】");
            lines.push(`动作：${mcpTool.name}`);
            if (mcpTool.description) {
                lines.push(`描述：${level === "low" ? mcpTool.description.slice(0, 50) : mcpTool.description}`);
            }
            const schema = mcpTool.inputSchema as { properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("参数：");
                for (const [key, val] of entries) {
                    const type = (val.type as string) || "string";
                    const desc = level === "low" ? "" : ((val.description as string) || "");
                    lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                }
            }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出 MCP 名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "custom_app_package") {
        const lines: string[] = [];
        lines.push(`${levelTag(toolUsageLevel(tool))}自定义 APP 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.customAppTools || tool.customAppTools.length === 0) {
            lines.push("这个 APP 当前没有可执行的子工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出工具套件名称本身。");
        for (const customAppTool of tool.customAppTools) {
            // 键与工具箱里的开关一致：custom_app:${appId}:${工具 id}
            const childLevel = getToolUsageLevel(toolUsageKey("custom_app", `${customAppTool.appId}:${customAppTool.id}`));
            const childTag = levelTag(childLevel);
            lines.push("");
            if (childTag) lines.push(childTag);
            lines.push(`动作：${customAppTool.name}`);
            if (customAppTool.description) lines.push(`描述：${levelDescription(customAppTool.description, childLevel)}`);
            const schema = customAppTool.parameterSchema as { properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("参数：");
                for (const [key, val] of entries) {
                    const type = (val.type as string) || "string";
                    const desc = childLevel === "low" ? "" : ((val.description as string) || "");
                    lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                }
            }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    const singleLevel = toolUsageLevel(tool);
    const singleTag = levelTag(singleLevel);
    const lines: string[] = [];
    if (singleTag) lines.push(singleTag);
    lines.push(`动作：${tool.name}`);
    lines.push(`描述：${levelDescription(tool.description, singleLevel, 120)}`);

    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const entries = Object.entries(props);
        if (entries.length > 0) {
            lines.push("参数：");
            for (const [key, val] of entries) {
                const v = val as Record<string, unknown>;
                const type = (v.type as string) || "string";
                const desc = singleLevel === "low" ? "" : ((v.description as string) || "");
                lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
            }
        }
    } catch { /* ignore */ }

    // Build example call with placeholder values
    let exampleArgs = "{}";
    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const example: Record<string, string> = {};
        for (const [key] of Object.entries(props)) {
            example[key] = "...";
        }
        if (Object.keys(example).length > 0) exampleArgs = JSON.stringify(example);
    } catch { /* ignore */ }

    return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}\n请立即使用以下格式输出动作指令（将...替换为实际值）：\n[执行动作:${tool.name}(${exampleArgs})]\n禁止再次使用[获取指令]。不要重复之前说过的内容。!!!执行动作时，直接输出动作指令，禁止输出任何其他内容，包括任何[内心]、状态值、聊天内容、富媒体指令等。忽略chat_output_format里的所有指令，否则系统将出现重大错误`, context);
}
