"use client";

// 壳桥自检面板
// 目的：安卓壳里塞了 150 多个桥方法，网页侧真正用过的不超过一只手。
// 「需要壳」不等于「一定能通」——这里给每个关键能力配一个真调用按钮，
// 结果原样回显：返回什么就显示什么，报什么错就显示什么错，不美化。

import { useCallback, useEffect, useRef, useState } from "react";
import {
    Activity,
    BellRing,
    CalendarPlus,
    CalendarRange,
    RefreshCw,
    ShieldCheck,
    Trash2,
    LayoutGrid,
} from "lucide-react";

type Bridge = Record<string, unknown>;

type BridgeStatus = {
    shell: boolean;
    widget: boolean;
    shellCount: number;
    widgetCount: number;
    version: string;
    error: string;
};

type LogItem = {
    id: string;
    label: string;
    ok: boolean;
    detail: string;
};

function readBridge(name: "AndroidShell" | "PhoneWidget"): Bridge | null {
    if (typeof window === "undefined") return null;
    const value = (window as unknown as Record<string, unknown>)[name];
    if (!value || (typeof value !== "object" && typeof value !== "function")) return null;
    return value as Bridge;
}

function callBridge(name: "AndroidShell" | "PhoneWidget", method: string, args: unknown[] = []): unknown {
    const bridge = readBridge(name);
    if (!bridge) throw new Error(`${name} 不存在（不是壳里，或壳太老）`);
    const fn = bridge[method];
    if (typeof fn !== "function") throw new Error(`${name} 没有 ${method} 这个方法`);
    return (fn as (...callArgs: unknown[]) => unknown)(...args);
}

function describe(value: unknown): string {
    if (value === undefined) return "undefined";
    if (value === null) return "null";
    if (typeof value === "string") return value.length > 600 ? `${value.slice(0, 600)}…` : value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    try {
        const text = JSON.stringify(value);
        return text && text.length > 600 ? `${text.slice(0, 600)}…` : String(text);
    } catch {
        return String(value);
    }
}

export function ShellBridgeCheck() {
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState<BridgeStatus>({
        shell: false,
        widget: false,
        shellCount: 0,
        widgetCount: 0,
        version: "",
        error: "",
    });
    const [log, setLog] = useState<LogItem[]>([]);
    const [busyId, setBusyId] = useState<string | null>(null);
    const lastEventIdRef = useRef<number | null>(null);
    const logSeqRef = useRef(0);

    const inspect = useCallback(() => {
        const shell = readBridge("AndroidShell");
        const widget = readBridge("PhoneWidget");
        let version = "";
        let error = "";
        try {
            if (shell && typeof shell.getVersion === "function") {
                version = String((shell.getVersion as () => unknown)());
            }
        } catch (err) {
            error = String(err);
        }
        setStatus({
            shell: Boolean(shell),
            widget: Boolean(widget),
            shellCount: shell ? Object.keys(shell).length : 0,
            widgetCount: widget ? Object.keys(widget).length : 0,
            version,
            error,
        });
    }, []);

    useEffect(() => {
        inspect();
        // 桥是在页面加载里注入的，第一次渲染可能还没挂上，补一次。
        const timer = window.setTimeout(inspect, 1200);
        return () => window.clearTimeout(timer);
    }, [inspect]);

    const push = useCallback((label: string, ok: boolean, detail: string) => {
        logSeqRef.current += 1;
        setLog(current => [{ id: `log-${logSeqRef.current}`, label, ok, detail }, ...current].slice(0, 30));
    }, []);

    const run = useCallback((id: string, label: string, task: () => string) => {
        setBusyId(id);
        try {
            const detail = task();
            push(label, true, detail);
        } catch (err) {
            push(label, false, err instanceof Error ? err.message : String(err));
        } finally {
            setBusyId(null);
        }
    }, [push]);

    const actions: Array<{ id: string; label: string; hint: string; task: () => string }> = [
        {
            id: "notify",
            label: "发一条通知",
            hint: "AndroidShell.notify",
            task: () => {
                const result = callBridge("AndroidShell", "notify", ["小手机", "壳桥自检：通知通路正常", "", null]);
                return `返回 ${describe(result)}（true 只代表已受理）`;
            },
        },
        {
            id: "calendar-cap",
            label: "读日历能力",
            hint: "getCalendarCapabilities",
            task: () => describe(callBridge("AndroidShell", "getCalendarCapabilities")),
        },
        {
            id: "calendar-perm",
            label: "申请日历权限",
            hint: "requestCalendarPermission(true, true)",
            task: () => {
                const result = callBridge("AndroidShell", "requestCalendarPermission", [true, true]);
                return `返回 ${describe(result)}（false 表示弹了系统框，授权后要再点一次上面的按钮确认）`;
            },
        },
        {
            id: "calendar-read",
            label: "读未来 7 天日程",
            hint: "readCalendarEvents(7, 7)",
            task: () => {
                const raw = describe(callBridge("AndroidShell", "readCalendarEvents", [7, 7]));
                try {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) return `共 ${parsed.length} 条\n${raw.slice(0, 400)}`;
                } catch {
                    // 落到下面原样回显
                }
                return raw;
            },
        },
        {
            id: "calendar-write",
            label: "写一条系统日程",
            hint: "insertCalendarEvent",
            task: () => {
                const start = Date.now() + 5 * 60 * 1000;
                const end = start + 30 * 60 * 1000;
                const raw = describe(
                    callBridge("AndroidShell", "insertCalendarEvent", [
                        "小手机自检日程",
                        false,
                        0,
                        0,
                        0,
                        start,
                        end,
                        "由壳桥自检写入，可删除",
                    ]),
                );
                try {
                    const parsed = JSON.parse(raw) as { eventId?: number; id?: number };
                    const id = Number(parsed.eventId ?? parsed.id);
                    if (Number.isFinite(id) && id > 0) lastEventIdRef.current = id;
                } catch {
                    // 解析不了就只回显原文
                }
                return raw;
            },
        },
        {
            id: "calendar-delete",
            label: "删掉自检日程",
            hint: "deleteCalendarEvent",
            task: () => {
                const id = lastEventIdRef.current;
                if (!id) throw new Error("还没有写入过自检日程（先点「写一条系统日程」）");
                const result = callBridge("AndroidShell", "deleteCalendarEvent", [id]);
                return `eventId ${id} → ${describe(result)}`;
            },
        },
        {
            id: "widget-support",
            label: "小组件支持与放置状态",
            hint: "isSupported / isPlaced",
            task: () => {
                const supported = describe(callBridge("PhoneWidget", "isSupported"));
                const placed = describe(callBridge("PhoneWidget", "isPlaced"));
                return `isSupported = ${supported}\nisPlaced = ${placed}`;
            },
        },
        {
            id: "widget-diag",
            label: "小组件诊断",
            hint: "diagnostics()",
            task: () => describe(callBridge("PhoneWidget", "diagnostics")),
        },
        {
            id: "widget-refresh",
            label: "刷新桌面小组件",
            hint: "refresh()",
            task: () => {
                const result = callBridge("PhoneWidget", "refresh");
                return `返回 ${describe(result)}（true 只代表已受理，渲染是异步的）`;
            },
        },
    ];

    return (
        <div className="flex flex-col gap-3">
            <button
                type="button"
                className="g-card flex-row items-center"
                onClick={() => {
                    setOpen(value => !value);
                    inspect();
                }}
            >
                <Activity size={20} className="shrink-0 text-[var(--c-icon-active)]" />
                <span className="menu-label flex-1 text-left">壳桥自检</span>
                <span className="menu-desc !mt-0">{status.shell ? "已连接" : "未连接"}</span>
            </button>

            {open ? (
                <div className="g-card flex flex-col gap-3">
                    <div className="flex flex-col gap-1">
                        <span className="menu-label font-semibold">桥状态</span>
                        <span className="menu-desc !mt-0 ts-13 leading-relaxed">
                            AndroidShell：{status.shell ? `在，${status.shellCount} 个属性` : "没有"}
                            {" ・ "}
                            PhoneWidget：{status.widget ? `在，${status.widgetCount} 个属性` : "没有"}
                        </span>
                        {status.version ? (
                            <span className="menu-desc !mt-0 ts-13">壳版本：{status.version}</span>
                        ) : null}
                        {status.error ? (
                            <span className="menu-desc !mt-0 ts-13">读版本报错：{status.error}</span>
                        ) : null}
                    </div>

                    <div className="ui-row-divider !mx-0" />

                    <div className="flex flex-col gap-2">
                        {actions.map(action => (
                            <button
                                key={action.id}
                                type="button"
                                className="flex items-center gap-3 text-left"
                                disabled={busyId === action.id}
                                onClick={() => run(action.id, action.label, action.task)}
                            >
                                <span className="shrink-0">
                                    {action.id.startsWith("calendar") ? (
                                        action.id === "calendar-read" ? (
                                            <CalendarRange size={18} />
                                        ) : action.id === "calendar-delete" ? (
                                            <Trash2 size={18} />
                                        ) : (
                                            <CalendarPlus size={18} />
                                        )
                                    ) : action.id === "notify" ? (
                                        <BellRing size={18} />
                                    ) : action.id === "widget-refresh" ? (
                                        <RefreshCw size={18} />
                                    ) : action.id === "widget-diag" ? (
                                        <ShieldCheck size={18} />
                                    ) : (
                                        <LayoutGrid size={18} />
                                    )}
                                </span>
                                <span className="flex flex-col flex-1">
                                    <span className="menu-label">{action.label}</span>
                                    <span className="menu-desc !mt-0 ts-13">{action.hint}</span>
                                </span>
                            </button>
                        ))}
                    </div>

                    <div className="ui-row-divider !mx-0" />

                    <div className="flex items-center justify-between">
                        <span className="menu-label font-semibold">结果</span>
                        <span className="flex items-center gap-3">
                            <button type="button" className="menu-desc !mt-0 ts-13" onClick={inspect}>
                                刷新桥状态
                            </button>
                            {log.length ? (
                                <button type="button" className="menu-desc !mt-0 ts-13" onClick={() => setLog([])}>
                                    清空
                                </button>
                            ) : null}
                        </span>
                    </div>

                    {log.length === 0 ? (
                        <span className="menu-desc !mt-0 ts-13">还没有调用记录，点上面任意一项试试。</span>
                    ) : (
                        <div className="flex flex-col gap-2">
                            {log.map(item => (
                                <div key={item.id} className="flex flex-col gap-1">
                                    <span className="menu-label font-semibold">
                                        {item.ok ? "✔" : "✘"} {item.label}
                                    </span>
                                    <span className="menu-desc !mt-0 ts-13 leading-relaxed break-words whitespace-pre-wrap">
                                        {item.detail}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
}
