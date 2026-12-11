import { getThemeAssetDataUrl, saveThemeAssetFromBlob } from "./theme-storage";
import type { ThemeAssetType } from "./theme-types";

// We can leverage the existing IndexedDB logic in theme-storage.ts by 
// just casting a custom type like "chat_bg" to ThemeAssetType to store chat assets.

export async function saveChatImageToIndexedDB(blob: Blob): Promise<string> {
    // "chat_bg" is not in ThemeAssetType strictly, but JS at runtime doesn't care.
    return saveThemeAssetFromBlob(blob, "chat_bg" as ThemeAssetType);
}

// 已经解码好的聊天背景（assetId → dataURL）。进聊天室时同步命中，
// 首帧就是最终壁纸，不会「先铺底色、后盖图」。上限 8 张，LRU 淘汰。
const backgroundCache = new Map<string, string>();
const BACKGROUND_CACHE_LIMIT = 8;

/** 同步取已缓存的背景图；没有就返回 null。 */
export function getCachedChatImage(id: string): string | null {
    const hit = backgroundCache.get(id);
    if (!hit) return null;
    backgroundCache.delete(id);
    backgroundCache.set(id, hit);
    return hit;
}

/** 预读背景图到缓存（不关心结果，失败也不影响）。 */
export async function preloadChatImage(id: string): Promise<void> {
    await getChatImageFromIndexedDB(id).catch(() => null);
}

export async function getChatImageFromIndexedDB(id: string): Promise<string | null> {
    const cached = getCachedChatImage(id);
    if (cached) return cached;
    const dataUrl = await getThemeAssetDataUrl(id);
    if (dataUrl) {
        backgroundCache.set(id, dataUrl);
        while (backgroundCache.size > BACKGROUND_CACHE_LIMIT) {
            const oldest = backgroundCache.keys().next().value;
            if (oldest === undefined) break;
            backgroundCache.delete(oldest);
        }
    }
    return dataUrl;
}

// 聊天提示音：同一套 IndexedDB 资产存储，类型标记换成 "chat_sound"。

export async function saveChatAudioToIndexedDB(blob: Blob): Promise<string> {
    return saveThemeAssetFromBlob(blob, "chat_sound" as ThemeAssetType);
}

export async function getChatAudioFromIndexedDB(id: string): Promise<string | null> {
    return getThemeAssetDataUrl(id);
}
