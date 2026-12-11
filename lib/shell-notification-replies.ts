// 通知栏「直接回复」的网页侧落盘队列。
//
// 链路：系统通知的回复框 → NotificationReplyReceiver（壳）把文本存进原生队列
// （peek + ack，不读走即清空）→ 这里定时 peek 出来存进 localStorage 并确认（ack）
// → 聊天页切到那个会话时取走、走正常发送流程。
//
// 为什么要落盘：WebView 里的 JS 随时可能被系统冻结或整页重载，
// 只在内存里过一手，回复就丢了；壳那边已经做了「网页确认后才删」，
// 网页侧就必须真的存下来，否则等于骗壳。

const KEY = "ai_phone_shell_notification_replies_v1";

export type ShellPendingReply = {
    id: string;
    sessionId: string;
    text: string;
    at: number;
};

function readAll(): ShellPendingReply[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = window.localStorage.getItem(KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is ShellPendingReply =>
            Boolean(item) && typeof item.id === "string" && typeof item.sessionId === "string" && typeof item.text === "string",
        );
    } catch {
        return [];
    }
}

function writeAll(items: ShellPendingReply[]): void {
    if (typeof window === "undefined") return;
    try {
        if (!items.length) window.localStorage.removeItem(KEY);
        else window.localStorage.setItem(KEY, JSON.stringify(items));
    } catch {
        /* 存储满了也不该影响聊天主流程 */
    }
}

/** 把壳 peek 出来的回复合并进来（按 id 去重），返回是否新增了内容。 */
export function storeShellReplies(items: ShellPendingReply[]): boolean {
    if (!items.length) return false;
    const current = readAll();
    const known = new Set(current.map(item => item.id));
    const added = items.filter(item => !known.has(item.id));
    if (!added.length) return false;
    writeAll([...current, ...added].slice(-50));
    return true;
}

/** 看某个会话还有没有没发出去的回复（不去除）。 */
export function peekShellRepliesForSession(sessionId: string): ShellPendingReply[] {
    return readAll().filter(item => item.sessionId === sessionId);
}

/** 发送成功后按 id 删除。 */
export function dropShellReply(id: string): void {
    const current = readAll();
    const next = current.filter(item => item.id !== id);
    if (next.length !== current.length) writeAll(next);
}
