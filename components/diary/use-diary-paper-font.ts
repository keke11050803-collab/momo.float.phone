import { useEffect, useMemo, useState, type CSSProperties } from "react";

import { fontFormatHint, isUsableFontDataUrl, repairFontDataUrl, sniffFontFormat } from "@/lib/font-asset";

const FAMILY = "AIPhoneDiaryEntryUserFont";

/**
 * 注入日记正文字体。
 *
 * 以前的写法是拼一段 @font-face 丢进 <style>，问题有两个：
 * 1. data URL 的 MIME 是 application/octet-stream 时浏览器直接拒绝加载，且不报错；
 * 2. 没有 src format() 提示，换浏览器时可能要靠猜。
 * 现在改成 FontFace API：先 load() 再 add()，加载失败就退回默认字体，
 * 成功后浏览器才会真正开始用它排版。
 */
export function useDiaryPaperFont(dataUrl: string | null, scale: number, family = FAMILY): CSSProperties {
  const [readyFamily, setReadyFamily] = useState<string | null>(null);

  useEffect(() => {
    if (!dataUrl) {
      setReadyFamily(null);
      return;
    }

    const repaired = repairFontDataUrl(dataUrl);
    if (!isUsableFontDataUrl(repaired)) {
      setReadyFamily(null);
      return;
    }

    if (typeof document === "undefined" || !document.fonts || typeof FontFace === "undefined") {
      // 极端降级环境：退回旧的 <style> 注入，至少原来的行为不变。
      setReadyFamily(family);
      return;
    }

    let cancelled = false;
    const format = fontFormatHint(sniffFontFormat(repaired));
    const source = format ? `url("${repaired}") format("${format}")` : `url("${repaired}")`;
    let face: FontFace | null = null;

    try {
      face = new FontFace(family, source);
    } catch {
      setReadyFamily(null);
      return;
    }

    const register = () => {
      if (cancelled || !face) return;
      try {
        document.fonts.add(face);
        setReadyFamily(family);
      } catch {
        setReadyFamily(null);
      }
    };

    // 字体文件往往几百 KB，等它 load 完再挂上去，避免半加载状态画出一堆方框。
    face.load().then(register, () => {
      if (cancelled) return;
      // 带 format() 提示被拒时再裸试一次，兼容个别浏览器对 format 值挑食的情况。
      try {
        const fallbackFace = new FontFace(family, `url("${repaired}")`);
        face = fallbackFace;
        return fallbackFace.load().then(register, () => {
          if (!cancelled) setReadyFamily(null);
        });
      } catch {
        setReadyFamily(null);
        return undefined;
      }
    });

    return () => {
      cancelled = true;
      if (face) {
        try {
          document.fonts.delete(face);
        } catch {
          /* 已经被移除过就算了 */
        }
      }
    };
  }, [dataUrl, family]);

  /**
   * 同时把变量写到根节点。
   * 日记详情弹层、portal 里的元素不在 <section class="diary-entry-app"> 里，
   * 只靠 section 上的 inline 变量它们继承不到，字体就不会生效。
   */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (readyFamily) {
      root.style.setProperty("--diary-entry-font-family", `"${readyFamily}", "NoteWall Ximai", var(--app-font-family)`);
    } else {
      root.style.removeProperty("--diary-entry-font-family");
    }
    return () => { root.style.removeProperty("--diary-entry-font-family"); };
  }, [readyFamily]);

  return useMemo(
    () =>
      ({
        ...(readyFamily ? { "--diary-entry-font-family": `"${readyFamily}", "NoteWall Ximai", var(--app-font-family)` } : {}),
        "--diary-entry-font-scale": String(scale),
      }) as CSSProperties,
    [readyFamily, scale],
  );
}
