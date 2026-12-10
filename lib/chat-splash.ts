import { kvGet, kvSet } from "./kv-db";
import { loadChatAppSettings, loadChatSessions } from "./chat-storage";

/** 聊天页底色（进聊天第一帧就铺这个色，壁纸到了再盖上去）。 */
export const CHAT_BG_COLOR_KEY = "ai_phone_chat_bg_color_v1";
export const CHAT_BG_COLOR_EVENT = "chat-bg-color-change";
export const DEFAULT_CHAT_BG_COLOR = "#191b1e";

export type ChatBgPreset = { id: string; label: string; color: string };

export const CHAT_BG_PRESETS: ChatBgPreset[] = [
    { id: "night", label: "深夜黑", color: "#191b1e" },
    { id: "graphite", label: "石墨灰", color: "#24262a" },
    { id: "navy", label: "藏蓝", color: "#1b2333" },
    { id: "forest", label: "墨绿", color: "#182219" },
    { id: "cocoa", label: "暖棕", color: "#241d18" },
    { id: "paper", label: "米白", color: "#f1f2f6" },
];

export function loadChatBackgroundColor(): string {
    try {
        const value = String(kvGet(CHAT_BG_COLOR_KEY) ?? "").trim();
        if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
    } catch {
        // 读不到就用默认色
    }
    return DEFAULT_CHAT_BG_COLOR;
}

export function saveChatBackgroundColor(color: string): void {
    const value = /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : DEFAULT_CHAT_BG_COLOR;
    try {
        kvSet(CHAT_BG_COLOR_KEY, value);
    } catch {
        return;
    }
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CHAT_BG_COLOR_EVENT, { detail: value }));
    }
}

function preloadOne(url: string): Promise<void> {
    return new Promise<void>(resolve => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
        };
        try {
            const img = new window.Image();
            img.onload = finish;
            img.onerror = finish;
            img.src = url;
            if (typeof img.decode === "function") img.decode().then(finish).catch(finish);
        } catch {
            finish();
        }
        window.setTimeout(finish, 900);
    });
}

/**
 * 预读聊天背景图。
 * 会话背景大多指向同一张（全局聊天背景），去重后实际只读一张，
 * 读完后浏览器缓存命中，进房间时不会再闪一下。
 */
export function preloadChatBackgrounds(): Promise<void> {
    if (typeof window === "undefined") return Promise.resolve();
    const urls = new Set<string>();
    try {
        const global = loadChatAppSettings()?.globalChatBackgroundImage?.trim();
        if (global) urls.add(global);
    } catch {
        // 忽略：设置读不到时只预读会话背景
    }
    try {
        for (const session of loadChatSessions()) {
            const bg = session?.backgroundImage?.trim();
            if (bg) urls.add(bg);
        }
    } catch {
        // 忽略：会话读不到时直接返回
    }
    if (urls.size === 0) return Promise.resolve();
    return Promise.all(Array.from(urls).slice(0, 6).map(preloadOne)).then(() => undefined);
}