"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { CallSttWarningDialog, hideCallSttWarningPermanently, isCallSttWarningHidden } from "./call-stt-warning-dialog";
import { createSTTSession } from "@/lib/stt-service";
import { resolveCloudSttCandidates, transcribeAudioBlob } from "@/lib/stt-cloud";
import { transcribeVoiceMessage } from "@/lib/stt-remote";

// ── Photo Input Modal ─────────────────────────────

interface PhotoInputModalProps {
    onSend: (description: string, imageDataUrl?: string) => void;
    onBatchSend?: (images: Array<{ description: string; imageDataUrl: string }>) => void;
    onClose: () => void;
}

export function PhotoInputModal({ onSend, onBatchSend, onClose }: PhotoInputModalProps) {
    const [desc, setDesc] = useState("");
    const [images, setImages] = useState<string[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;
        const readPromises = files.map(file => {
            return new Promise<string>((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.readAsDataURL(file);
            });
        });
        Promise.all(readPromises).then(newUrls => {
            setImages(prev => [...prev, ...newUrls]);
        });
        e.target.value = "";
    };

    const handleRemoveImage = (index: number) => {
        setImages(prev => prev.filter((_, i) => i !== index));
    };

    const canSend = images.length > 0;

    const handleConfirm = () => {
        if (!canSend) return;
        if (onBatchSend) {
            onBatchSend(images.map(url => ({ description: desc.trim(), imageDataUrl: url })));
        } else {
            images.forEach(url => onSend(desc.trim(), url));
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={e => e.stopPropagation()}
                className="modal-dialog max-w-[340px]"
            >
                <div className="flex items-center justify-between w-full">
                    <span className="ts-16 font-semibold text-[var(--c-text)]">发送照片</span>
                    {images.length > 0 && (
                        <span className="ts-12 text-[var(--c-icon)]">已选 {images.length} 张</span>
                    )}
                </div>

                {images.length === 0 ? (
                    <div
                        className="w-full rounded-xl flex items-center justify-center ui-placeholder-gradient overflow-hidden cursor-pointer relative"
                        style={{ minHeight: "130px" }}
                        onClick={() => fileInputRef.current?.click()}
                    >
                        <div className="flex flex-col items-center gap-2 py-6">
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--c-icon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="12" y1="5" x2="12" y2="19" />
                                <line x1="5" y1="12" x2="19" y2="12" />
                            </svg>
                            <span className="ts-12 text-[var(--c-icon)]">点击选择图片（可多选）</span>
                        </div>
                    </div>
                ) : (
                    <div className="w-full flex flex-col gap-2.5 max-h-[260px] overflow-y-auto">
                        <div className="grid grid-cols-3 gap-2">
                            {images.map((url, idx) => (
                                <div key={idx} className="relative aspect-square rounded-lg overflow-hidden border border-[var(--c-card-border)] bg-[var(--c-input)] group">
                                    <img src={url} alt={`preview-${idx}`} className="w-full h-full object-cover" />
                                    <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); handleRemoveImage(idx); }}
                                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center text-xs leading-none"
                                        title="移除"
                                    >✕</button>
                                </div>
                            ))}
                            <div
                                onClick={() => fileInputRef.current?.click()}
                                className="aspect-square rounded-lg border-2 border-dashed border-[var(--c-card-border)] flex flex-col items-center justify-center cursor-pointer hover:border-[var(--c-icon)]"
                            >
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-icon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="12" y1="5" x2="12" y2="19" />
                                    <line x1="5" y1="12" x2="19" y2="12" />
                                </svg>
                                <span className="text-[10px] text-[var(--c-icon)] mt-1">添加</span>
                            </div>
                        </div>
                    </div>
                )}

                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={handleFileChange}
                />

                <div className="flex gap-3 w-full mt-1">
                    <button
                        onClick={onClose}
                        className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1"
                    >取消</button>
                    <button
                        onClick={handleConfirm}
                        disabled={!canSend}
                        className="ui-btn ui-btn-success flex-1"
                    >发送{images.length > 1 ? ` (${images.length})` : ""}</button>
                </div>
            </div>
        </div>
    );
}

// ── Red Packet Modal ─────────────────────────────

interface RedPacketModalProps {
    mode: "red_packet" | "transfer";
    isGroup?: boolean;
    onSend: (amount: number, label: string, count?: number) => void;
    onClose: () => void;
}

export function RedPacketModal({ mode, isGroup, onSend, onClose }: RedPacketModalProps) {
    const [amount, setAmount] = useState("");
    const [label, setLabel] = useState("");
    const [count, setCount] = useState("1");

    const isRedPacket = mode === "red_packet";
    const title = isRedPacket ? "发红包" : "转账";
    const defaultLabel = isRedPacket ? "恭喜发财，大吉大利" : "";
    // Brand-specific colors: WeChat red packet / transfer (CSS variables)
    const color = isRedPacket ? "var(--c-redpacket)" : "var(--c-transfer)";

    const handleSend = () => {
        const num = parseFloat(amount);
        if (!num || num <= 0) return;
        const cnt = isRedPacket ? (isGroup ? Math.max(1, parseInt(count, 10) || 1) : 1) : undefined;
        onSend(num, label.trim() || defaultLabel, cnt);
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={e => e.stopPropagation()}
                className="w-[300px] bg-[var(--c-card)] rounded-2xl overflow-hidden"
            >
                {/* Brand-colored header -- kept as inline style */}
                <div
                    className="p-5 flex flex-col items-center gap-2"
                    style={{ background: color }}
                >
                    <div className="ts-28">{isRedPacket ? "🧧" : "💰"}</div>
                    <div className="text-white ts-16 font-semibold">{title}</div>
                </div>
                <div className="p-5 flex flex-col gap-3.5">
                    <div>
                        <div className="ts-12 text-[var(--c-icon)] mb-1.5">金额</div>
                        <div className="flex items-center gap-2">
                            <span
                                className="ts-24 font-bold"
                                style={{ color }}
                            >¥</span>
                            <input
                                value={amount}
                                onChange={e => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                                placeholder="0.00"
                                type="text"
                                inputMode="decimal"
                                className="flex-1 py-2 border-none ts-28 font-bold outline-none text-center bg-transparent"
                                style={{ borderBottom: `2px solid ${color}` }}
                                        />
                        </div>
                    </div>
                    {isRedPacket && isGroup && (
                        <div>
                            <div className="ts-12 text-[var(--c-icon)] mb-1.5">个数</div>
                            <input
                                value={count}
                                onChange={e => setCount(e.target.value.replace(/[^0-9]/g, ""))}
                                placeholder="1"
                                type="text"
                                inputMode="numeric"
                                className="ui-input w-full"
                            />
                        </div>
                    )}
                    <div>
                        <div className="ts-12 text-[var(--c-icon)] mb-1.5">
                            {isRedPacket ? "留言" : "备注"}
                        </div>
                        <input
                            value={label}
                            onChange={e => setLabel(e.target.value)}
                            placeholder={defaultLabel || "添加备注"}
                            className="ui-input w-full"
                        />
                    </div>
                    <div className="flex gap-3 mt-1">
                        <button
                            onClick={onClose}
                            className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1"
                        >取消</button>
                        <button
                            onClick={handleSend}
                            disabled={!parseFloat(amount)}
                            className="flex-1 py-2.5 rounded-lg border-none text-white ts-14 font-semibold"
                            style={{
                                background: parseFloat(amount) ? color : "var(--c-icon)",
                                cursor: parseFloat(amount) ? "pointer" : "default",
                            }}
                        >{isRedPacket ? "塞入红包" : "确认转账"}</button>
                    </div>
                </div>
            </div>
        </div>
    );
}

// ── Location Input Modal ─────────────────────────────

interface LocationInputModalProps {
    onSend: (locationName: string) => void;
    onClose: () => void;
}

export function LocationInputModal({ onSend, onClose }: LocationInputModalProps) {
    const [loc, setLoc] = useState("");

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={e => e.stopPropagation()}
                className="modal-dialog"
            >
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">分享位置</div>
                <div
                    className="w-full h-[100px] rounded-xl flex items-center justify-center relative ui-map-gradient"
                >
                    <div className="ui-map-grid" />
                    <div className="text-4xl relative z-1">📍</div>
                </div>
                <input
                    value={loc}
                    onChange={e => setLoc(e.target.value)}
                    placeholder="输入地点名称..."
                    className="ui-input w-full"
                    onKeyDown={e => { if (e.key === "Enter" && loc.trim()) onSend(loc.trim()); }}
                />
                <div className="flex gap-3 w-full">
                    <button
                        onClick={onClose}
                        className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1"
                    >取消</button>
                    <button
                        onClick={() => { if (loc.trim()) onSend(loc.trim()); }}
                        disabled={!loc.trim()}
                        className="ui-btn ui-btn-success flex-1"
                    >发送</button>
                </div>
            </div>
        </div>
    );
}

// ── Text Photo Modal ─────────────────────────────

interface TextPhotoModalProps {
    onSend: (text: string) => void;
    onClose: () => void;
}

export function TextPhotoModal({ onSend, onClose }: TextPhotoModalProps) {
    const [text, setText] = useState("");

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">文字图片</div>
                <div className="w-full h-[100px] rounded-xl flex items-center justify-center ui-placeholder-gradient">
                    <span className="ts-13 text-[var(--c-text)] opacity-60 px-4 text-center leading-relaxed">
                        {text.trim() || "输入文字，生成图片"}
                    </span>
                </div>
                <textarea
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="描述图片内容..."
                    className="ui-input w-full"
                    rows={3}
                    style={{ resize: "none" }}
                />
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        onClick={() => { if (text.trim()) onSend(text.trim()); }}
                        disabled={!text.trim()}
                        className="ui-btn ui-btn-success flex-1"
                    >发送</button>
                </div>
            </div>
        </div>
    );
}

// ── System Instruction Modal ─────────────────────────────

interface SystemInstructionModalProps {
    onSend: (text: string) => void;
    onClose: () => void;
}

export function SystemInstructionModal({ onSend, onClose }: SystemInstructionModalProps) {
    const [text, setText] = useState("");
    const trimmed = text.trim();

    const submit = () => {
        if (!trimmed) return;
        onSend(trimmed);
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">系统指令注入</div>
                <label className="w-full flex flex-col gap-2">
                    <span className="menu-label">指令内容</span>
                    <textarea
                        value={text}
                        onChange={e => setText(e.target.value)}
                        onKeyDown={e => {
                            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                                e.preventDefault();
                                submit();
                            }
                        }}
                        aria-label="系统指令内容"
                        className="ui-input w-full min-h-[160px]"
                        rows={6}
                        style={{ resize: "vertical" }}
                    />
                </label>
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        onClick={submit}
                        disabled={!trimmed}
                        className="ui-btn ui-btn-primary flex-1"
                    >注入</button>
                </div>
            </div>
        </div>
    );
}

// ── Voice Record Modal ─────────────────────────────

interface VoiceRecordModalProps {
    characterId: string;
    onSend: (text: string, audioDataUrl?: string, voiceHint?: string) => void;
    onClose: () => void;
}

export function VoiceRecordModal({ characterId, onSend, onClose }: VoiceRecordModalProps) {
    // 录音后优先使用角色绑定的识别配置，再尝试原有服务端识别。
    const useCloudStt = true;
    const [state, setState] = useState<"idle" | "recording" | "processing" | "done">("idle");
    const [inputMode, setInputMode] = useState<"voice" | "text">("voice");
    const [interim, setInterim] = useState("");
    const [finalText, setFinalText] = useState("");
    // 只给模型看的隐藏描述（“只有喘息声”之类），界面上永远不显示
    const [voiceHint, setVoiceHint] = useState("");
    const [manualText, setManualText] = useState("");
    const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
    const [showSttWarning, setShowSttWarning] = useState(false);
    const sttRef = useRef<{ start: () => void; stop: () => void; abort: () => void } | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const streamRef = useRef<MediaStream | null>(null);
    const gotFinalRef = useRef(false);
    const transcribeOnStopRef = useRef(false);
    const aliveRef = useRef(true);
    const maxTimerRef = useRef<number | null>(null);

    const clearMaxTimer = useCallback(() => {
        if (maxTimerRef.current !== null) {
            window.clearTimeout(maxTimerRef.current);
            maxTimerRef.current = null;
        }
    }, []);

    const releaseStream = useCallback(() => {
        try { streamRef.current?.getTracks().forEach(t => t.stop()); } catch { /* ignore */ }
        streamRef.current = null;
    }, []);

    const showSttCompatibilityWarning = useCallback(() => {
        if (isCallSttWarningHidden()) {
            setInputMode("text");
            return;
        }
        setShowSttWarning(true);
    }, []);

    const handleNeverShowSttWarning = useCallback(() => {
        hideCallSttWarningPermanently();
        setShowSttWarning(false);
        setInputMode("text");
    }, []);

    const stopRecorder = useCallback(() => {
        clearMaxTimer();
        const rec = recorderRef.current;
        if (!rec) {
            releaseStream();
            return;
        }
        try {
            if (rec.state !== "inactive") rec.stop();
            else releaseStream();
        } catch {
            releaseStream();
        }
    }, [clearMaxTimer, releaseStream]);

    const transcribe = useCallback(async (blob: Blob) => {
        setState("processing");
        setInterim("识别中...");
        try {
            let msg: { label: string; hint: string } | undefined;
            let lastError: unknown;
            for (const candidate of resolveCloudSttCandidates(characterId)) {
                try {
                    const text = await transcribeAudioBlob(blob, candidate);
                    if (text.trim()) { msg = { label: text.trim(), hint: "" }; break; }
                } catch (error) { lastError = error; }
                if (!aliveRef.current) return;
            }
            if (!msg) {
                try { msg = await transcribeVoiceMessage(blob); }
                catch (error) { throw lastError ?? error; }
            }
            if (!aliveRef.current) return;
            setVoiceHint(msg.hint);
            if (msg.label || msg.hint) {
                setFinalText(msg.label);
                setState("done");
                setInterim("");
            } else {
                setState("idle");
                setInterim("没听清，再说一次？");
            }
        } catch (e) {
            if (!aliveRef.current) return;
            setState("idle");
            setInterim(e instanceof Error && e.message ? `${e.message}，也可以点右上角 Aa 打字` : "转写失败，也可以点右上角 Aa 打字");
        }
    }, [characterId]);

    const handleRecorded = useCallback((blob: Blob | null) => {
        if (!aliveRef.current) return;
        if (blob && blob.size > 512) {
            const reader = new FileReader();
            reader.onload = () => { if (aliveRef.current) setAudioDataUrl(reader.result as string); };
            reader.readAsDataURL(blob);
        }
        if (!transcribeOnStopRef.current) return;
        transcribeOnStopRef.current = false;
        if (blob && blob.size > 512) {
            void transcribe(blob);
        } else {
            setState("idle");
            setInterim("没录到声音，再按一次试试");
        }
    }, [transcribe]);

    const startRecording = useCallback(async () => {
        setInterim("");
        setFinalText("");
        setVoiceHint("");
        setAudioDataUrl(null);
        setState("idle");
        chunksRef.current = [];
        gotFinalRef.current = false;
        transcribeOnStopRef.current = false;

        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            setInterim("当前环境无法录音");
            showSttCompatibilityWarning();
            return;
        }

        // 桌面：先确认浏览器支持 Web Speech，再开麦，避免闪一下录音界面
        let stt: { start: () => void; stop: () => void; abort: () => void } | null = null;
        if (!useCloudStt) {
            const session = createSTTSession({
                onInterim: (t) => setInterim(t),
                onFinal: (t) => {
                    gotFinalRef.current = true;
                    setFinalText(t);
                    setState("done");
                    stopRecorder();
                },
                onError: (e) => {
                    setInterim(e);
                    setState("idle");
                    stopRecorder();
                    showSttCompatibilityWarning();
                },
                onEnd: () => {
                    if (!gotFinalRef.current) {
                        setState("idle");
                        stopRecorder();
                    }
                },
                onNoSpeech: () => {
                    setInterim("未检测到语音");
                    setState("idle");
                    stopRecorder();
                    showSttCompatibilityWarning();
                },
            }, "zh-CN");
            if (!session.isSupported) {
                showSttCompatibilityWarning();
                return;
            }
            stt = session;
        }

        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (error) {
            stt?.abort();
            const name = error instanceof DOMException ? error.name : "";
            const reason = name === "NotAllowedError" ? "麦克风权限被拒绝，请检查系统麦克风总开关及小坊的麦克风权限"
                : name === "NotFoundError" ? "系统未找到可用麦克风"
                : name === "NotReadableError" ? "麦克风无法读取，可能被其他应用占用或系统音频设备异常"
                : name === "SecurityError" ? "当前网页环境不允许访问麦克风"
                : `打开麦克风失败${error instanceof Error ? `（${error.name}：${error.message}）` : ""}`;
            setInterim(reason);
            if (!useCloudStt) showSttCompatibilityWarning();
            return;
        }
        if (!aliveRef.current) {
            stream.getTracks().forEach(t => t.stop());
            stt?.abort();
            return;
        }
        streamRef.current = stream;

        // 优先 opus：体积小，服务端 ffmpeg 还能转
        const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
            .find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
        let recorder: MediaRecorder;
        try {
            recorder = mime
                ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
                : new MediaRecorder(stream);
        } catch {
            stt?.abort();
            releaseStream();
            setInterim("当前环境无法录音");
            return;
        }
        recorderRef.current = recorder;
        recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
        recorder.onstop = () => {
            clearMaxTimer();
            releaseStream();
            const blob = chunksRef.current.length > 0
                ? new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" })
                : null;
            handleRecorded(blob);
        };
        recorder.start();
        // 3 分钟上限；再长请分段发
        maxTimerRef.current = window.setTimeout(() => { stopRecorder(); }, 180_000);

        sttRef.current = stt;
        setState("recording");
        setInterim(useCloudStt ? "🎙️ 录音中，说完点方块" : "🎙️ 正在听...");
        stt?.start();
    }, [clearMaxTimer, handleRecorded, releaseStream, showSttCompatibilityWarning, stopRecorder, useCloudStt]);

    const stopRecording = () => {
        if (useCloudStt) {
            const rec = recorderRef.current;
            if (!rec || rec.state === "inactive") {
                setState("idle");
                setInterim("没在录音，再按一次麦克风");
                return;
            }
            transcribeOnStopRef.current = true;
            setState("processing");
            setInterim("识别中...");
            stopRecorder();
            return;
        }
        sttRef.current?.stop();
        stopRecorder();
        setState("processing");
        setInterim("识别中...");
    };

    const resetRecording = useCallback(() => {
        clearMaxTimer();
        transcribeOnStopRef.current = false;
        sttRef.current?.abort();
        sttRef.current = null;
        try {
            if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
        } catch { /* ignore */ }
        releaseStream();
        chunksRef.current = [];
        setState("idle");
        setInterim("");
        setFinalText("");
        setVoiceHint("");
        setAudioDataUrl(null);
    }, [clearMaxTimer, releaseStream]);

    useEffect(() => () => {
        aliveRef.current = false;
        clearMaxTimer();
        sttRef.current?.abort();
        try {
            if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
        } catch { /* ignore */ }
        releaseStream();
    }, [clearMaxTimer, releaseStream]);

    const switchInputMode = () => {
        if (inputMode === "voice") {
            resetRecording();
            setInputMode("text");
        } else {
            setState("idle");
            setInterim("");
            setFinalText("");
            setVoiceHint("");
            setAudioDataUrl(null);
            setInputMode("voice");
        }
    };

    const canSend = inputMode === "text" ? !!manualText.trim() : state === "done" && (!!finalText.trim() || !!voiceHint);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog relative">
                <button
                    type="button"
                    className="voice-input-mode-toggle"
                    onClick={switchInputMode}
                    aria-label={inputMode === "voice" ? "切换到文字输入" : "切换到语音输入"}
                    title={inputMode === "voice" ? "文字输入" : "语音输入"}
                >
                    {inputMode === "voice" ? "Aa" : (
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                            <line x1="12" y1="19" x2="12" y2="22" />
                        </svg>
                    )}
                </button>
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">语音消息</div>
                <div className="w-full min-h-[80px] flex flex-col items-center justify-center gap-3 py-4">
                    {inputMode === "text" ? (
                        <textarea
                            value={manualText}
                            onChange={e => setManualText(e.target.value)}
                            className="voice-text-mode-input"
                            placeholder="输入语音条内容..."
                            rows={3}
                        />
                    ) : (
                        <>
                            {state === "idle" && (
                                <button onClick={startRecording} className="w-[64px] h-[64px] rounded-full bg-[var(--c-success)] flex items-center justify-center">
                                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                    </svg>
                                </button>
                            )}
                            {state === "recording" && (
                                <button onClick={stopRecording} className="w-[64px] h-[64px] rounded-full bg-[var(--c-danger)] flex items-center justify-center" style={{ animation: "voicecall-pulse 1.5s ease-in-out infinite" }}>
                                    <svg width="24" height="24" viewBox="0 0 24 24" fill="white"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                                </button>
                            )}
                            {state === "processing" && (
                                <div className="w-[64px] h-[64px] rounded-full bg-[var(--c-input)] flex items-center justify-center">
                                    <svg width="24" height="24" viewBox="0 0 24 24" className="animate-spin" fill="none" stroke="var(--c-icon)" strokeWidth="2"><path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" /></svg>
                                </div>
                            )}
                            {state === "done" && (
                                <>
                                    <div className="ts-14 text-[var(--c-text)] text-center px-4 leading-relaxed">{finalText || "已录好一段语音"}</div>
                                    <button type="button" onClick={resetRecording} className="ts-12 text-[var(--c-icon)] underline underline-offset-2">重录</button>
                                </>
                            )}
                            {interim && (
                                <span className="ts-13 text-[var(--c-icon)] text-center px-3 leading-snug">{interim}</span>
                            )}
                            {state === "idle" && !interim && (
                                <span className="ts-12 text-[var(--c-icon)] text-center px-3">
                                    {useCloudStt ? "点麦克风开始录，说完点方块自动转文字" : "点麦克风开始说话，说完点方块"}
                                </span>
                            )}
                        </>
                    )}
                </div>
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        onClick={() => {
                            if (!canSend) return;
                            if (inputMode === "text") onSend(manualText.trim());
                            else onSend(finalText.trim(), audioDataUrl || undefined, voiceHint || undefined);
                        }}
                        disabled={!canSend}
                        className="ui-btn ui-btn-success flex-1"
                    >发送</button>
                </div>
                {showSttWarning && (
                    <CallSttWarningDialog
                        title="语音消息提示"
                        message={useCloudStt
                            ? "麦克风没有打开。请在系统设置里允许「小手机」使用麦克风，再回来试一次。也可以点右上角 Aa，改用文字输入来发送语音条内容。"
                            : "当前浏览器可能不支持语音识别、系统麦克风权限未开启，或麦克风没有输入。你可以点击右上角 Aa，改用文字输入来发送语音条内容。"}
                        onClose={() => setShowSttWarning(false)}
                        onNeverShow={handleNeverShowSttWarning}
                    />
                )}
            </div>
        </div>
    );
}
