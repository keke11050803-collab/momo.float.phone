function emitDownloadNotice(kind: "success" | "error" | "info", message: string): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("app-global-notice", { detail: { kind, message, at: Date.now() } }));
}

export type DownloadFileOptions = {
    disableNativeShare?: boolean;
    nativeShareOnly?: boolean;
    /** 壳内保存位置：图片进相册、语音进音乐库、文件/ZIP 进下载目录。 */
    destination?: "image" | "audio" | "file";
    /** 写盘进度（仅原生通道回调，浏览器路径不会触发）。 */
    onProgress?: (progress: { percent: number; note: string }) => void;
};

/** 保存结果：mode 说明真正走通的通道，message 是可以直接展示给用户的文案。 */
export type DownloadResult = {
    mode: "native-blob" | "native-chunk" | "native-base64" | "share" | "browser";
    message: string;
};

/** android-shell 壳的 WebView UA 后缀标识（见 MainActivity.kt 的 userAgentString 拼接）。 */
const FLOAT_SHELL_UA_MARK = "FloatShell/";

/** 壳暴露的原生桥（能力按需特性检测，非壳环境为 undefined）。 */
type FloatShellBridge = {
    saveBase64File?: (fileName: string, base64: string) => boolean;
    saveBase64Media?: (fileName: string, base64: string, kind: string) => boolean;
    openUrl?: (url: string) => boolean;
    launchExternalApp?: (packageName: string, dataUrl: string) => boolean;
    /** 直链交给系统下载管理器（真后台）；返回是否成功入队 */
    downloadUrl?: (url: string, fileName: string) => boolean;
    /** 大文件分块写入，避免整个备份变成单个 base64 字符串 */
    beginChunkedFile?: (fileName: string) => string;
    appendChunkedFile?: (token: string, base64Chunk: string) => boolean;
    finishChunkedFile?: (token: string) => boolean;
    abortChunkedFile?: (token: string) => void;
    /** 原生剪贴板兜底 */
    copyText?: (text: string) => boolean;
    /** blob 通道：壳先写应用缓存，再后台转存「下载」，成功/失败都有原生提示 */
    beginBlob?: (name: string, mime: string, size: number, totalChunks: number) => string;
    pushBlobChunk?: (index: number, base64Chunk: string) => void;
    endBlob?: () => void;
    failBlob?: (message: string) => void;
    /** 壳版本号（诊断用） */
    getVersion?: () => string;
};

function readFloatShellBridge(): FloatShellBridge | null {
    if (typeof window === "undefined" || typeof navigator === "undefined") return null;
    if (!navigator.userAgent.includes(FLOAT_SHELL_UA_MARK)) return null;
    return (window as unknown as { AndroidShell?: FloatShellBridge }).AndroidShell ?? null;
}

/** 是否运行在 android-shell 壳内（普通浏览器/iOS 均为 false）。 */
export function isFloatShell(): boolean {
    return readFloatShellBridge() !== null;
}

/**
 * 用壳的桥能力打开外部 App / URL（桌宠联动）。
 * 优先按自定义 scheme 走 ACTION_VIEW（对方声明了 intent-filter 即可，不要求正在运行），
 * 失败时退回按包名唤起。非壳环境返回 false，调用方自行兜底。
 */
export function openInFloatShell(url: string, packageName?: string): boolean {
    const bridge = readFloatShellBridge();
    if (!bridge) return false;
    const direct = bridge.openUrl;
    if (direct) {
        try {
            if (direct(url)) return true;
        } catch {
            // 落到包名唤起
        }
    }
    if (packageName && bridge.launchExternalApp) {
        try {
            return bridge.launchExternalApp(packageName, url);
        } catch {
            return false;
        }
    }
    return false;
}

export function isAndroidBrowser(): boolean {
    return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

export function isIOSBrowser(): boolean {
    if (typeof navigator === "undefined") return false;
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    return /iPad|iPhone|iPod/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** 2MB 一块：足够小，避免 WebView JS Bridge 单次字符串和 Java Base64 峰值。 */
const NATIVE_CHUNK_BYTES = 2 * 1024 * 1024;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const step = 0x8000;
    for (let index = 0; index < bytes.length; index += step) {
        binary += String.fromCharCode(...bytes.subarray(index, Math.min(bytes.length, index + step)));
    }
    return btoa(binary);
}

/** 分块直写「下载」目录（旧版 APK 的通道）；失败一律抛错，不再静默返回 false。 */
async function saveBlobInChunks(
    blob: Blob,
    filename: string,
    bridge: FloatShellBridge,
    onProgress?: DownloadFileOptions["onProgress"],
): Promise<boolean> {
    if (blob.size <= 0) throw new Error("导出内容为空，未写入文件");
    if (!bridge.beginChunkedFile || !bridge.appendChunkedFile || !bridge.finishChunkedFile) return false;
    const token = bridge.beginChunkedFile(filename) || "";
    if (!token) {
        throw new Error("手机拒绝创建文件（可能是存储空间不足，或系统不允许写入「下载」目录）");
    }
    try {
        let offset = 0;
        while (offset < blob.size) {
            const end = Math.min(blob.size, offset + NATIVE_CHUNK_BYTES);
            const chunk = await blob.slice(offset, end).arrayBuffer();
            if (!bridge.appendChunkedFile(token, arrayBufferToBase64(chunk))) {
                throw new Error("写入中断：手机侧没有接受这一块数据（可能是存储空间不足）");
            }
            offset = end;
            onProgress?.({ percent: Math.floor((offset / blob.size) * 100), note: `正在写入手机：${formatMegabytes(offset)} / ${formatMegabytes(blob.size)}` });
            // 每写几块就让出一次主线程，避免转圈动画被卡死。
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (!bridge.finishChunkedFile(token)) {
            throw new Error("文件没有完整落盘（手机侧收尾失败，请检查存储空间）");
        }
        onProgress?.({ percent: 100, note: "已写入手机" });
        return true;
    } catch (error) {
        bridge.abortChunkedFile?.(token);
        throw error;
    }
}

/** blob 通道的块大小：比直写小一半，单次 JS↔Java 字符串更轻。 */
const NATIVE_BLOB_CHUNK_BYTES = 1024 * 1024;

/**
 * 首选通道：壳的 beginBlob → pushBlobChunk × N → endBlob。
 * 好处是壳先写应用缓存（不受「下载」目录权限/MediaStore 失败影响），
 * 再在后台线程转存到「下载」，成功和失败都有原生 Toast 提示。
 */
async function saveBlobViaNativeBlob(
    blob: Blob,
    filename: string,
    bridge: FloatShellBridge,
    onProgress?: DownloadFileOptions["onProgress"],
): Promise<boolean> {
    if (!bridge.beginBlob || !bridge.pushBlobChunk || !bridge.endBlob) return false;
    if (blob.size <= 0) throw new Error("导出内容为空，未写入文件");
    const mime = blob.type || "application/octet-stream";
    const total = Math.max(1, Math.ceil(blob.size / NATIVE_BLOB_CHUNK_BYTES));
    const started = bridge.beginBlob(filename, mime, blob.size, total);
    if (started !== "ok") {
        if (started === "unsupported") throw new Error("这台手机系统太老（安卓 9 以下），暂时存不了文件");
        throw new Error("手机拒绝创建临时文件（可能是缓存空间不足）");
    }
    try {
        for (let index = 0; index < total; index += 1) {
            const start = index * NATIVE_BLOB_CHUNK_BYTES;
            const end = Math.min(blob.size, start + NATIVE_BLOB_CHUNK_BYTES);
            const chunk = await blob.slice(start, end).arrayBuffer();
            bridge.pushBlobChunk(index, arrayBufferToBase64(chunk));
            onProgress?.({ percent: Math.floor(((index + 1) / total) * 100), note: `正在交给手机：${formatMegabytes(end)} / ${formatMegabytes(blob.size)}` });
            if (index % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        bridge.endBlob();
        onProgress?.({ percent: 100, note: "已交给手机，正在转存到「下载」" });
        return true;
    } catch (error) {
        try {
            bridge.failBlob?.(error instanceof Error ? error.message : String(error));
        } catch {
            // 清理失败无阻碍
        }
        throw error;
    }
}

function formatMegabytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

/** 诊断：一句话描述当前容器到底是什么、能走哪条保存通道。 */
export function describeSaveCapability(): string {
    if (typeof window === "undefined" || typeof navigator === "undefined") return "未知环境";
    const bridge = readFloatShellBridge();
    if (!bridge) {
        if (isAndroidBrowser()) return "安卓浏览器（不是 APK 壳）：系统可能拦掉下载";
        if (isIOSBrowser()) return "iOS Safari：走系统分享面板";
        return "电脑浏览器：直接下载";
    }
    let version = "未知";
    try {
        version = String(bridge.getVersion?.() ?? "未知");
    } catch {
        version = "读取失败";
    }
    const caps = [
        bridge.beginBlob && bridge.pushBlobChunk && bridge.endBlob ? "直写✓" : "直写✗",
        bridge.beginChunkedFile ? "分块✓" : "分块✗",
        bridge.saveBase64File ? "整块✓" : "整块✗",
    ].join(" · ");
    return `原生壳 v${version} · ${caps}`;
}

async function downloadFileInternal(blob: Blob, filename: string, options: DownloadFileOptions = {}): Promise<DownloadResult> {
    const url = URL.createObjectURL(blob);
    const anchorDownload = () => {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.rel = "noopener";
        document.body.appendChild(a);
        try {
            a.click();
        } finally {
            a.remove();
        }
    };

    const shouldUseNativeShare = options.nativeShareOnly || (!options.disableNativeShare && isIOSBrowser());
    if (shouldUseNativeShare) {
        const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
        const canNativeShare = typeof navigator !== "undefined"
            && typeof navigator.share === "function"
            && typeof navigator.canShare === "function"
            && navigator.canShare({ files: [file] });
        if (canNativeShare) {
            try {
                await navigator.share({ files: [file] });
                emitDownloadNotice("success", `已打开系统分享：${filename}`);
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                return { mode: "share", message: `已打开系统分享：${filename}` };
            } catch (err) {
                // User explicitly dismissed the share sheet → respect it, don't force a download.
                if (err instanceof DOMException && err.name === "AbortError") {
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    throw new Error("已取消保存");
                }
                // Any other failure (webview without real file-share support, lost user
                // activation, etc.) is surfaced to the caller on iOS instead of opening
                // the blob URL, which can navigate away from the app.
            }
        }
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        throw new Error(`${filename}：当前浏览器没有成功打开系统分享，请在 Safari 中重试，或导出轻量备份后再试`);
    }

    // 壳环境中 blob: + a[download] 通常无法落盘，必须使用原生桥；失败时一律抛出真实原因，
    // 让调用方（数据管理弹窗）把原因显示在屏幕上，而不是发一个没人监听的事件后假装成功。
    const shell = readFloatShellBridge();
    if (shell) {
        const destination = options.destination ?? "file";
        const savedNotice = destination === "image"
            ? `已保存到相册（Pictures/小手机）：${filename}`
            : destination === "audio"
                ? `已保存到音乐库（Music/小手机）：${filename}`
                : `已保存到手机「下载」目录：${filename}`;
        try {
            // 相册 / 音乐库：体积小，且希望系统图库立刻能看到。
            if (destination !== "file" && shell.saveBase64Media) {
                if (blob.size > 12 * 1024 * 1024) {
                    throw new Error(`${filename} 有 ${formatMegabytes(blob.size)}，超过 12MB，无法直接写入相册/音乐库`);
                }
                if (!shell.saveBase64Media(filename, await blobToBase64(blob), destination)) {
                    throw new Error(`${filename} 保存失败：系统拒绝写入，请检查存储空间`);
                }
                emitDownloadNotice("success", savedNotice);
                return { mode: "native-base64", message: savedNotice };
            }

            // 首选：壳的 blob 通道 —— 先写应用缓存，再后台转存「下载」，成功/失败都有原生提示。
            let blobError: string | null = null;
            if (shell.beginBlob && shell.pushBlobChunk && shell.endBlob) {
                try {
                    if (await saveBlobViaNativeBlob(blob, filename, shell, options.onProgress)) {
                        const message = `已交给手机保存：${filename}。转存完成后系统会提示「已保存到下载」。`;
                        emitDownloadNotice("success", message);
                        return { mode: "native-blob", message };
                    }
                } catch (error) {
                    blobError = error instanceof Error ? error.message : String(error);
                }
            }

            // 次选：分块直写「下载」目录（旧版 APK 的通道）。
            let chunkError: string | null = null;
            if (shell.beginChunkedFile && shell.appendChunkedFile && shell.finishChunkedFile) {
                try {
                    await saveBlobInChunks(blob, filename, shell, options.onProgress);
                    emitDownloadNotice("success", savedNotice);
                    return { mode: "native-chunk", message: savedNotice };
                } catch (error) {
                    chunkError = error instanceof Error ? error.message : String(error);
                }
            }

            // 兜底：整块 base64，仅限小文件。
            if (shell.saveBase64File && blob.size <= 8 * 1024 * 1024) {
                try {
                    if (shell.saveBase64File(filename, await blobToBase64(blob))) {
                        emitDownloadNotice("success", savedNotice);
                        return { mode: "native-base64", message: savedNotice };
                    }
                } catch {
                    // 三条通道全灭时统一报在后面
                }
            }

            let version = "未知";
            try {
                version = String(shell.getVersion?.() ?? "未知");
            } catch {
                version = "读取失败";
            }
            const reasons = [
                blobError ? `直写通道：${blobError}` : "",
                chunkError ? `分块通道：${chunkError}` : "",
            ].filter(Boolean);
            if (reasons.length > 0) {
                throw new Error(`保存到手机失败（壳 v${version}）—— ${reasons.join("；")}`);
            }
            throw new Error(`当前 APK（v${version}）没有可用的保存通道，请安装最新版 APK 后重试`);
        } finally {
            setTimeout(() => URL.revokeObjectURL(url), 1500);
        }
    }

    try {
        anchorDownload();
        // 浏览器无法确认最终落盘，因此提示为已触发，不虚报成功。
        const message = `已触发浏览器下载：${filename}。如果下载列表没有记录，请检查浏览器下载权限后重试。`;
        emitDownloadNotice("info", message);
        return { mode: "browser", message };
    } catch (error) {
        throw new Error(`${filename} 下载启动失败：${error instanceof Error ? error.message : "浏览器拒绝了下载请求"}`);
    } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

/**
 * 下载统一入口：即使调用方吞掉 Promise rejection，也先向全局 UI 发出可见错误。
 * 浏览器无法确认用户是否真的保存成功，因此成功提示使用“已发起/已交给系统”，不虚报落盘。
 */
export async function downloadFile(blob: Blob, filename: string, options: DownloadFileOptions = {}): Promise<DownloadResult> {
    try {
        return await downloadFileInternal(blob, filename, options);
    } catch (error) {
        const reason = error instanceof Error ? error.message : "未知错误";
        emitDownloadNotice("error", `${filename} 下载失败：${reason}`);
        throw error;
    }
}

/** Blob → 纯 base64（去掉 data URL 前缀），供壳的 saveBase64File 使用。 */
function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = String(reader.result || "");
            const comma = result.indexOf(",");
            resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(reader.error ?? new Error("读取文件内容失败"));
        reader.readAsDataURL(blob);
    });
}

/**
 * 把 http(s) 直链交给壳的系统下载管理器（DownloadManager）：系统托管，
 * 切后台、锁屏、退出 App 都会继续下载，完成后通知栏提示。
 * 非壳环境、非直链、或入队失败时返回 false，由调用方走原有兜底路径。
 */
export function downloadUrlInFloatShell(url: string, filename: string): boolean {
    const bridge = readFloatShellBridge();
    if (!bridge?.downloadUrl) return false;
    if (!/^https?:\/\//i.test(url)) return false;
    try {
        return bridge.downloadUrl(url, filename);
    } catch {
        return false;
    }
}

/** 把站内相对地址补成绝对地址（壳的原生下载器拿不到页面 base，必须给完整 URL）。 */
function toAbsoluteUrl(url: string): string {
    if (/^https?:\/\//i.test(url)) return url;
    try {
        return new URL(url, window.location.href).href;
    } catch {
        return url;
    }
}

export async function downloadUrl(url: string, filename: string): Promise<void> {
    // 直链优先走壳的原生下载：页面里的 fetch→blob 一旦进后台就被暂停，
    // 交给系统下载器才能真正「离开界面继续下」。
    if (downloadUrlInFloatShell(toAbsoluteUrl(url), filename)) {
        emitDownloadNotice("success", `已交给系统下载管理器：${filename}`);
        return;
    }

    let blob: Blob | null = null;

    try {
        const res = await fetch(url);
        if (res.ok) blob = await res.blob();
    } catch { /* CORS or network error — try proxy */ }

    if (!blob && /^https?:\/\//.test(url)) {
        try {
            const res = await fetch("/api/tool-proxy", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url, method: "GET" }),
            });
            if (res.ok) blob = await res.blob();
        } catch { /* proxy also failed */ }
    }

    if (blob) {
        await downloadFile(blob, filename);
    } else if (readFloatShellBridge()) {
        emitDownloadNotice("error", `${filename} 下载失败：资源请求和站内代理均未取得文件，Android 壳无法保存。请检查网络、资源链接或跨域限制后重试。`);
    } else {
        // 普通浏览器仍尝试打开原始链接，但明确告知这只是兜底尝试，不代表下载成功。
        const a = document.createElement("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        emitDownloadNotice("info", `${filename}无法直接保存，已尝试打开原始链接；若没有下载，请检查浏览器下载权限或资源链接。`);
    }
}
