"use client";

// 生活现场「自动调用接口」面板。
//
// 为什么要有这一页：生活现场有三条链路会自己去打模型——页内场景自主回合、
// 七日日程自动续排、服务端挂着的主动消息预约。之前三条全开且不分角色，
// 用户只要开着生活现场，所有角色都在烧同一个 API。这一页干三件事：
//   1. 指定自动任务用哪个接口（全局默认 + 按角色单独选）
//   2. 三条链路分别开关（想省钱就一条条关）
//   3. 勾选「允许自动调用」的角色，没勾的一律不自发请求
// 最下面显示最近几次自动调用是谁、什么时候、为什么——不用再去翻诊断日志。

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Trash2 } from "lucide-react";

import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import type { ApiConfig } from "@/lib/settings-types";
import { Toggle } from "@/components/ui/form";
import {
    clearLifeApiCallLog,
    describeLifeApiConfig,
    isLifeAutoCharacterAllowed,
    LIFE_API_TASK_LABELS,
    loadLifeApiPolicy,
    readLifeApiCallLog,
    saveLifeApiPolicy,
    type LifeApiCallLogEntry,
    type LifeApiPolicy,
    type LifeApiTaskKind,
} from "@/lib/life/life-api-policy";

function fmtCallTime(iso: string): string {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return iso;
    const d = new Date(ms);
    const p2 = (n: number) => String(n).padStart(2, "0");
    const clock = `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    const diffMin = Math.round((Date.now() - ms) / 60000);
    if (diffMin <= 0) return `${clock} · 刚刚`;
    if (diffMin < 60) return `${clock} · ${diffMin} 分钟前`;
    if (diffMin < 60 * 24) return `${clock} · ${Math.round(diffMin / 60)} 小时前`;
    return clock;
}

export function LifeApiPanel() {
    const [policy, setPolicy] = useState<LifeApiPolicy>(() => loadLifeApiPolicy());
    const [characters, setCharacters] = useState<Character[]>([]);
    const [configs, setConfigs] = useState<ApiConfig[]>([]);
    const [log, setLog] = useState<LifeApiCallLogEntry[]>([]);
    const [flash, setFlash] = useState("");

    const reload = useCallback(() => {
        setPolicy(loadLifeApiPolicy());
        setCharacters(loadCharacters());
        setConfigs(loadApiConfigs());
        setLog(readLifeApiCallLog());
    }, []);

    useEffect(() => {
        reload();
    }, [reload]);

    /** 所有修改立即落库，同时广播事件，生活现场那边会立刻重新读一遍。 */
    const commit = useCallback((next: LifeApiPolicy) => {
        setPolicy(next);
        saveLifeApiPolicy(next);
        setFlash("已保存");
        window.setTimeout(() => setFlash(current => (current === "已保存" ? "" : current)), 1500);
    }, []);

    const patch = useCallback((value: Partial<LifeApiPolicy>) => {
        commit({ ...loadLifeApiPolicy(), ...value });
    }, [commit]);

    const setCharacter = useCallback((characterId: string, value: { auto?: boolean; configId?: string }) => {
        const current = loadLifeApiPolicy();
        const existing = current.characters[characterId] ?? { auto: true };
        const auto = value.auto ?? existing.auto !== false;
        const configId = value.configId !== undefined ? value.configId : existing.configId;
        const nextCharacters = { ...current.characters };
        if (auto && !configId) delete nextCharacters[characterId];
        else nextCharacters[characterId] = configId ? { auto, configId } : { auto };
        commit({ ...current, characters: nextCharacters });
    }, [commit]);

    const allowedCount = useMemo(
        () => characters.filter(character => isLifeAutoCharacterAllowed(policy, character.id)).length,
        [characters, policy],
    );

    const bindingMap = useMemo(() => {
        const bindings = loadBindingConfig();
        const map: Record<string, string> = {};
        for (const character of characters) {
            map[character.id] = resolveBinding(bindings, character.id, "life").apiConfigId ?? "";
        }
        return map;
    }, [characters]);

    const toggles: Array<{ key: "sceneAutonomy" | "scheduleRenewal" | "proactiveMessages"; label: string; desc: string }> = [
        { key: "sceneAutonomy", label: "页内场景自主回合", desc: "你停在生活现场时，角色每 2~4 分钟自己说一句。最费额度的一条。" },
        { key: "scheduleRenewal", label: "七日日程自动续排", desc: "后台每 60 秒巡检，未来日程不够一天就重生成七天。每个角色 6 小时最多一次。" },
        { key: "proactiveMessages", label: "后台主动消息预约", desc: "把「过一会儿让角色来说话」挂到服务端，App 关了也能弹通知。" },
    ];

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 rounded-[16px] bg-black/[0.03] p-3.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-col">
                        <span className="menu-label">自动调用总开关</span>
                        <span className="menu-desc !mt-0">
                            关掉之后，生活现场一条自动请求都不会发出去。手动发消息、手动生成日程照常。
                        </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        {flash && <span className="text-[calc(11px*var(--app-text-scale,1))] text-emerald-600">{flash}</span>}
                        <Toggle checked={policy.masterEnabled} onChange={next => patch({ masterEnabled: next })} />
                    </div>
                </div>

                <div className="flex flex-col gap-1.5 border-t border-black/5 pt-2">
                    <span className="menu-label">自动任务默认用哪个接口</span>
                    <select
                        className="ui-select"
                        value={policy.defaultConfigId ?? ""}
                        onChange={event => patch({ defaultConfigId: event.target.value || undefined })}
                        disabled={!policy.masterEnabled}
                    >
                        <option value="">跟随配置绑定（谁绑谁的就是谁的）</option>
                        {configs.map(config => (
                            <option key={config.id} value={config.id}>
                                {(config.name?.trim() || config.defaultModel || config.provider) + "（" + config.provider + "）"}
                            </option>
                        ))}
                    </select>
                    <span className="menu-desc !mt-0">
                        选一个就所有自动请求都走它，省得逐个角色绑。下面每个角色还能再单独指定。
                    </span>
                </div>
            </div>

            <div className="flex flex-col gap-3 rounded-[16px] bg-black/[0.03] p-3.5">
                <span className="menu-label">三条自动链路</span>
                {toggles.map(item => (
                    <div key={item.key} className="flex items-start justify-between gap-2 border-t border-black/5 pt-2">
                        <div className="flex min-w-0 flex-col">
                            <span className="menu-label">{item.label}</span>
                            <span className="menu-desc !mt-0">{item.desc}</span>
                        </div>
                        <Toggle
                            checked={policy[item.key]}
                            onChange={next => patch({ [item.key]: next } as Partial<LifeApiPolicy>)}
                            disabled={!policy.masterEnabled}
                        />
                    </div>
                ))}
            </div>

            <div className="flex flex-col gap-2 rounded-[16px] bg-black/[0.03] p-3.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-col">
                        <span className="menu-label">允许自动调用的角色</span>
                        <span className="menu-desc !mt-0">
                            {"已勾 " + allowedCount + " / " + characters.length + " 个。没勾的角色不会自己发请求，但你自己找它聊天不受影响。"}
                        </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline"
                            onClick={() => commit({ ...loadLifeApiPolicy(), characters: {} })}
                        >
                            全部允许
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline"
                            onClick={() => {
                                const current = loadLifeApiPolicy();
                                const next: LifeApiPolicy["characters"] = {};
                                for (const character of characters) {
                                    next[character.id] = { ...(current.characters[character.id] ?? {}), auto: false };
                                }
                                commit({ ...current, characters: next });
                            }}
                        >
                            全部禁止
                        </button>
                    </div>
                </div>

                {characters.length === 0 && (
                    <div className="text-[calc(12px*var(--app-text-scale,1))] text-gray-400">还没有角色。</div>
                )}

                {characters.map(character => {
                    const allowed = isLifeAutoCharacterAllowed(policy, character.id);
                    const override = policy.characters[character.id]?.configId ?? "";
                    return (
                        <div key={character.id} className="flex items-center justify-between gap-2 border-t border-black/5 pt-2">
                            <div className="flex min-w-0 flex-col">
                                <span className="menu-label truncate">{character.name}</span>
                                <span className="menu-desc !mt-0">
                                    {override
                                        ? "单独指定：" + describeLifeApiConfig(override)
                                        : "绑定：" + describeLifeApiConfig(bindingMap[character.id])}
                                </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                                <select
                                    className="ui-select max-w-[150px]"
                                    value={override}
                                    onChange={event => setCharacter(character.id, { configId: event.target.value })}
                                    disabled={!policy.masterEnabled || !allowed}
                                >
                                    <option value="">跟随默认</option>
                                    {configs.map(config => (
                                        <option key={config.id} value={config.id}>
                                            {config.name?.trim() || config.defaultModel || config.provider}
                                        </option>
                                    ))}
                                </select>
                                <Toggle
                                    checked={allowed}
                                    onChange={next => setCharacter(character.id, { auto: next })}
                                    disabled={!policy.masterEnabled}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="flex flex-col gap-2 rounded-[16px] bg-black/[0.03] p-3.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-col">
                        <span className="menu-label">最近自动调用</span>
                        <span className="menu-desc !mt-0">谁在什么时候、因为什么去打了模型。只记本机，最多 20 条。</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                        <button type="button" className="ui-btn ui-btn-outline" onClick={reload}>
                            刷新
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-soft-danger"
                            onClick={() => { clearLifeApiCallLog(); setLog([]); }}
                        >
                            <Trash2 size={13} strokeWidth={2} />
                            清空
                        </button>
                    </div>
                </div>

                {log.length === 0 && (
                    <div className="flex items-center gap-1.5 text-[calc(12px*var(--app-text-scale,1))] text-gray-400">
                        <Check size={13} strokeWidth={2} />
                        最近没有自动调用记录。
                    </div>
                )}

                {log.slice(0, 8).map((entry, index) => (
                    <div key={entry.at + "-" + index} className="flex flex-col gap-0.5 border-t border-black/5 pt-2">
                        <div className="flex items-center justify-between gap-2">
                            <span className="menu-label truncate">
                                {(entry.characterName || "某角色") + " · " + LIFE_API_TASK_LABELS[entry.task as LifeApiTaskKind]}
                            </span>
                            <span className="shrink-0 text-[calc(11px*var(--app-text-scale,1))] text-gray-400">{fmtCallTime(entry.at)}</span>
                        </div>
                        <span className="menu-desc !mt-0">
                            {"接口：" + (entry.apiName || describeLifeApiConfig(entry.apiConfigId))}
                            {entry.ok === false ? " · 失败" : ""}
                            {entry.detail ? " · " + entry.detail : ""}
                        </span>
                    </div>
                ))}
            </div>

            <div className="text-[calc(11px*var(--app-text-scale,1))] leading-relaxed text-gray-400">
                小提示：想彻底不烧额度，把总开关关掉最干脆；只想留一点点，就关掉「页内场景自主回合」，
                它是最能耗的一条。改完立刻生效，不用重启。
            </div>
        </div>
    );
}
