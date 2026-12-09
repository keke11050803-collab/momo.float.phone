"use client";

import { useEffect } from "react";

import { isPerfLiteEnabled, PERF_LITE_CLASS, PERF_LITE_STORAGE_KEY } from "@/lib/performance-mode";

/**
 * 首屏对齐：<head> 里的内联脚本已经把 class 打上去了；
 * 这里只做兜底同步（脚本被 CSP 拦掉、或 localStorage 与 class 不一致时修正），
 * 并监听其它标签页切换开关的 storage 事件。
 */
export function PerfLiteRuntime() {
    useEffect(() => {
        const apply = () => {
            const enabled = isPerfLiteEnabled();
            document.documentElement.classList.toggle(PERF_LITE_CLASS, enabled);
        };
        apply();
        const onStorage = (event: StorageEvent) => {
            if (event.key === PERF_LITE_STORAGE_KEY) apply();
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, []);

    return null;
}
