/** A turn receives a copy, so changes only affect the next recording/answer. */
export type CallLanguages = { input: "zh" | "en"; output: "default" | "zh" | "en" };
export function callLanguageNote(language: CallLanguages["output"]): string | undefined {
    if (language === "default") return undefined;
    if (language === "zh") return "本轮通话请用中文回答，保留角色设定与既有控制标记规则。";
    return "本轮通话请用英文台词回答，并为每句提供中文释义。每组单独一行，严格使用 英文台词 | 中文释义 的格式。中文释义只供字幕显示。保留角色设定与既有控制标记规则。";
}
