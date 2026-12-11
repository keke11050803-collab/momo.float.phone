// lib/browser-notification.ts
// Browser Notification API wrapper for background alerts.

import { loadChatAppSettings } from "./chat-storage";

let _notifCounter = 0;

/** 安卓壳暴露的原生桥（见 android-shell MainActivity.ShellBridge）。 */
type ShellNotificationBridge = { notify?: (...args: unknown[]) => unknown };

function getShellBridge(): ShellNotificationBridge | null {
    if (typeof window === "undefined") return null;
    const shell = (window as unknown as { AndroidShell?: ShellNotificationBridge }).AndroidShell;
    return shell && typeof shell.notify === "function" ? shell : null;
}

/** 是否运行在自带通知能力的安卓壳里。 */
export function isShellNotificationAvailable(): boolean {
    return getShellBridge() !== null;
}

/** Check if notifications are enabled in app settings. */
export function isNotificationEnabled(): boolean {
    if (typeof window === "undefined") return false;
    const settings = loadChatAppSettings();
    if (settings.browserNotificationsEnabled !== true) return false;
    // 壳里没有 Notification API，但有原生桥，开关打开即可用。
    if (getShellBridge()) return true;
    if (!("Notification" in window)) return false;
    return Notification.permission === "granted";
}

/** Request notification permission from the browser. Returns true if granted. */
export async function requestNotificationPermission(): Promise<boolean> {
    if (typeof window === "undefined") return false;
    if (getShellBridge()) return true;
    if (!("Notification" in window)) return false;
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") return false;

    const result = await new Promise<NotificationPermission>((resolve) => {
        let settled = false;
        const finish = (permission: NotificationPermission) => {
            if (settled) return;
            settled = true;
            resolve(permission);
        };

        try {
            const request = Notification.requestPermission(finish);
            if (request && typeof request.then === "function") {
                request.then(finish).catch(() => finish(Notification.permission));
            }
        } catch {
            finish(Notification.permission);
        }

        window.setTimeout(() => finish(Notification.permission), 3000);
    });

    return result === "granted";
}

function constructNotification(title: string, payload: NotificationOptions): void {
    try {
        const notification = new Notification(title, payload);
        notification.onclick = () => {
            window.focus();
            notification.close();
        };
    } catch {
        // Android Chrome/Edge: "Illegal constructor" — handled by the SW path below.
    }
}

/**
 * Send a browser notification if enabled and page is hidden.
 * Does nothing if page is visible, permission denied, or setting is off.
 *
 * Android Chrome/Edge does NOT support the `new Notification()` constructor in
 * pages (throws Illegal constructor) — notifications there must go through the
 * service worker's showNotification(). We prefer the SW path everywhere and fall
 * back to the constructor (desktop / dev where the SW isn't registered).
 */
export function sendBrowserNotification(
    title: string,
    options?: { body?: string; icon?: string; sessionId?: string },
): void {
    if (!isNotificationEnabled()) return;
    if (!document.hidden) return;

    // 安卓壳：WebView 没有 Notification API，直接调原生桥弹系统通知。
    const shell = getShellBridge();
    if (shell?.notify) {
        const notify = shell.notify;
        const body = options?.body || "";
        // 壳的签名随版本变：1.0.30 起是 (title, body, avatarUrl, sessionId)，之前只有
        // 两个参数。桥是按「参数个数」反射找方法的，个数对不上就直接报错——
        // 1.0.30 就是这么把通知全弄哑的（网页传两个、壳要四个）。
        // 先按新签名调，失败再退回旧签名，两边都能通。
        try {
            notify(title, body, options?.icon || "", options?.sessionId || null);
        } catch {
            try {
                notify(title, body);
            } catch {
                /* 桥调用失败就静默放弃，不影响聊天主流程 */
            }
        }
        return;
    }

    const payload: NotificationOptions = {
        body: options?.body,
        icon: options?.icon || "/icon-192.png",
        tag: `ai-phone-${Date.now()}-${_notifCounter++}`,
    };

    if ("serviceWorker" in navigator) {
        // `ready` never rejects and may hang forever when no SW is registered
        // (dev mode) — race it with a short timeout, then fall back.
        const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 800));
        Promise.race([navigator.serviceWorker.ready, timeout])
            .then((registration) => {
                if (registration && typeof registration.showNotification === "function") {
                    return registration.showNotification(title, payload);
                }
                constructNotification(title, payload);
            })
            .catch(() => constructNotification(title, payload));
        return;
    }
    constructNotification(title, payload);
}
