"use client";

// 通话「按住说话」共享逻辑（非 iOS 通话输入方案，三个通话界面共用）。
// 按下开始录音，松开停止并送云端转写，太短视为误触直接丢弃。
// 卸载时自动取消录音并释放麦克风。

import { useCallback, useEffect, useRef, useState } from "react";
import {
    resolveCloudSttCandidates,
    startCallRecording,
    transcribeAudioBlob,
    type ActiveCallRecording,
} from "@/lib/stt-cloud";
import { transcribeVoiceBlob } from "@/lib/stt-remote";

export type HoldToTalkRecState = "idle" | "recording" | "transcribing";

const MIN_RECORDING_MS = 400;

export type HoldToTalkOptions = {
    /** 用于按角色绑定解析识别配置 */
    characterId?: string;
    appId?: string;
    /** 当前是否允许开始录音（如通话状态是否 IDLE） */
    canStart: () => boolean;
    /** 录音真正开始（麦克风已打开） */
    onRecordingStart?: () => void;
    /** 松手后进入转写阶段 */
    onTranscribeStart?: () => void;
    /** 转写成功，text 非空 */
    onTranscript: (text: string) => void;
    /** 录音/转写失败或被丢弃（太短、没声音）。UI 应回到待命态 */
    onError?: (message: string) => void;
};

export type HoldToTalkHandle = {
    recState: HoldToTalkRecState;
    error: string;
    /** 铺到按钮上的指针事件（含防止长按弹菜单） */
    pressHandlers: {
        onPointerDown: (e: React.PointerEvent) => void;
        onPointerUp: (e: React.PointerEvent) => void;
        onPointerCancel: (e: React.PointerEvent) => void;
        onContextMenu: (e: React.MouseEvent) => void;
    };
};

export function useHoldToTalk(options: HoldToTalkOptions): HoldToTalkHandle {
    const [recState, setRecState] = useState<HoldToTalkRecState>("idle");
    const [error, setError] = useState("");
    const recordingRef = useRef<ActiveCallRecording | null>(null);
    const startedAtRef = useRef(0);
    const startingRef = useRef(false);
    const busyRef = useRef(false);
    const pressedRef = useRef(false);
    const mountedRef = useRef(true);
    const optionsRef = useRef(options);
    optionsRef.current = options;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            recordingRef.current?.cancel();
            recordingRef.current = null;
        };
    }, []);

    const fail = useCallback((message: string) => {
        if (!mountedRef.current) return;
        busyRef.current = false;
        setRecState("idle");
        setError(message);
        optionsRef.current.onError?.(message);
    }, []);

    const handlePress = useCallback(async () => {
        if (startingRef.current || recordingRef.current || busyRef.current) return;
        if (!optionsRef.current.canStart()) return;
        pressedRef.current = true;
        setError("");
        startingRef.current = true;
        try {
            const recording = await startCallRecording();
            startingRef.current = false;
            if (!mountedRef.current || !pressedRef.current) { recording.cancel(); return; }
            recordingRef.current = recording;
            startedAtRef.current = Date.now();
            setRecState("recording");
            optionsRef.current.onRecordingStart?.();
        } catch (e) {
            startingRef.current = false;
            fail(e instanceof Error ? e.message : String(e));
        }
    }, [fail]);

    const handleRelease = useCallback(async () => {
        pressedRef.current = false;
        const recording = recordingRef.current;
        if (!recording) return;
        recordingRef.current = null;

        const heldMs = Date.now() - startedAtRef.current;
        if (heldMs < MIN_RECORDING_MS) {
            recording.cancel();
            fail("说话时间太短，请按住说完再松开");
            return;
        }

        busyRef.current = true;
        setRecState("transcribing");
        optionsRef.current.onTranscribeStart?.();
        try {
            const blob = await recording.stop();
            if (!blob) { fail("没有录到声音"); return; }
            // 依次试：角色绑定的识别配置 → 其余配置（例如硅基流动当备用）→ 自家 ear/asr。
            // 前面几家的超时/额度/域名抽风都不应该把「按住说话」整条堵死。
            const candidates = resolveCloudSttCandidates(optionsRef.current.characterId, optionsRef.current.appId);
            let text = "";
            let lastError: unknown = null;
            for (const candidate of candidates) {
                try {
                    const got = await transcribeAudioBlob(blob, candidate);
                    if (got.trim()) { text = got.trim(); break; }
                    lastError = new Error("没有识别到内容");
                } catch (e) {
                    lastError = e;
                }
                if (!mountedRef.current) return;
            }
            if (!text) {
                try {
                    const fallback = await transcribeVoiceBlob(blob);
                    if (fallback.trim()) text = fallback.trim();
                } catch (e) {
                    lastError = lastError ?? e;
                }
            }
            if (!mountedRef.current) return;
            setRecState("idle");
            if (!text) {
                fail(lastError instanceof Error ? lastError.message : "没有识别到内容");
                return;
            }
            busyRef.current = false;
            setError("");
            optionsRef.current.onTranscript(text);
        } catch (e) {
            fail(e instanceof Error ? e.message : String(e));
        }
    }, [fail]);

    return {
        recState,
        error,
        pressHandlers: {
            onPointerDown: (e) => {
                e.preventDefault();
                try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                void handlePress();
            },
            onPointerUp: (e) => {
                e.preventDefault();
                void handleRelease();
            },
            onPointerCancel: (e) => {
                e.preventDefault();
                pressedRef.current = false;
                recordingRef.current?.cancel();
                recordingRef.current = null;
                fail("录音已取消");
            },
            onContextMenu: (e) => { e.preventDefault(); },
        },
    };
}
