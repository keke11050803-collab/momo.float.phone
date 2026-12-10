import { loadChatAppSettings, loadChatSessions } from "./chat-storage";

/** 聊天 App 开屏底色；空字符串表示跟随当前主题底色。 */
const COLOR_KEY = "chat-splash-color";

export const CHAT_SPLASH_COLOR_EVENT = "chat-splash-color-updated";

export function loadChatSplashColor(): string {
    if (typeof window === "undefined") return "";
    try {
        return window.localStorage.getItem(COLOR_KEY) || "";
    } catch {
        return "";
    }
}

export function saveChatSplashColor(value: string): void {
    if (typeof window === "undefined") return;
    try {
        if (value) window.localStorage.setItem(COLOR_KEY, value);
        else window.localStorage.removeItem(COLOR_KEY);
    } catch {
        // 隐私模式等写入失败时忽略，本次会话内仍然生效
    }
    window.dispatchEvent(new Event(CHAT_SPLASH_COLOR_EVENT));
}

export function resolveChatSplashBackground(): string {
    return loadChatSplashColor() || "var(--c-page-body-bg)";
}

export const CHAT_SPLASH_PRESETS: Array<{ value: string; label: string }> = [
    { value: "", label: "跟随主题" },
    { value: "#ffffff", label: "白" },
    { value: "#f5efe6", label: "米白" },
    { value: "#fde8ed", label: "淡粉" },
    { value: "#e6f0fa", label: "淡蓝" },
    { value: "#e7f3ea", label: "淡绿" },
    { value: "#efe8fa", label: "淡紫" },
    { value: "#1c1c1e", label: "深灰" },
];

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
