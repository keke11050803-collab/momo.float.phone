import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { loadChatAppSettings, loadChatSessions } from "./chat-storage";

/**
 * 预读聊天背景图。
 *
 * 背景图在数据库里存的是图片编号（不是网址），所以必须走 getChatImageFromIndexedDB 真读一次；
 * 读完会写进 chat-asset-storage 的内存缓存，进房间时 getCachedChatImage 同步命中，
 * 不会再有「先铺底色、后盖图」。
 *
 * 优先只读全局聊天背景这一张：绝大多数会话都指向它，读到就收工，不再扫会话。
 * 只有全局没设图时，才退回逐个会话去读（最多 8 张）。
 */
export async function preloadChatBackgrounds(): Promise<void> {
    if (typeof window === "undefined") return;
    const globalBackground = readGlobalBackground();
    if (globalBackground) {
        // 本来就是 data:/http 地址 → 不用读库；是图片编号 → 读这一次就够。
        if (isStoredAssetId(globalBackground)) {
            await getChatImageFromIndexedDB(globalBackground).catch(() => null);
        }
        return;
    }
    const ids = new Set<string>();
    try {
        for (const session of loadChatSessions()) {
            const bg = session?.backgroundImage?.trim();
            if (bg) ids.add(bg);
        }
    } catch {
        // 会话读不到就直接返回，不阻塞任何东西
        return;
    }
    const targets = Array.from(ids).filter(isStoredAssetId).slice(0, 8);
    if (targets.length === 0) return;
    await Promise.all(targets.map(id => getChatImageFromIndexedDB(id).catch(() => null)));
}

function readGlobalBackground(): string {
    try {
        return loadChatAppSettings()?.globalChatBackgroundImage?.trim() || "";
    } catch {
        return "";
    }
}

/** data:/http 地址本来就是现成的，只有「图片编号」才需要读库。 */
function isStoredAssetId(value: string): boolean {
    return Boolean(value) && !value.startsWith("data:") && !value.startsWith("http");
}
