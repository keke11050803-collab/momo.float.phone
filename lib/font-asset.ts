/**
 * 字体资源上传/读取的 MIME 修复。
 *
 * 背景：Windows 版 Chrome 在 <input type="file"> 里选 .ttf/.otf 时，
 * file.type 经常是空字符串。空 MIME 会一路传下去变成
 * data:application/octet-stream;base64,...，
 * 而 @font-face 的 src 拿到非 font/* 的 data URL 会静默拒绝加载，
 * 表现就是「导入了字体但界面一点没变」。
 *
 * 这里做两件事：
 * 1. 上传时按扩展名补出正确的 MIME（File 对象本身带 type 才能让 blobToDataUrl 写出对的 data URL）。
 * 2. 读取历史记录时，如果存的是坏 MIME，用文件头魔数嗅探出真实格式并重写 data URL，
 *    让用户不必重新导入一遍。
 */

export type FontFormat = "truetype" | "opentype" | "woff" | "woff2" | "collection";

const EXTENSION_MIME: Record<string, string> = {
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  ttc: "font/collection",
};

const FORMAT_MIME: Record<FontFormat, string> = {
  truetype: "font/ttf",
  opentype: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  collection: "font/collection",
};

const FORMAT_HINT: Record<FontFormat, string> = {
  truetype: "truetype",
  opentype: "opentype",
  woff: "woff",
  woff2: "woff2",
  collection: "collection",
};

/** data URL 里的 MIME 是否已经是浏览器认得的字体类型。 */
export function isFontMimeType(mime: string): boolean {
  const normalized = (mime || "").toLowerCase();
  return normalized.startsWith("font/") || normalized === "application/font-woff" || normalized === "application/font-woff2" || normalized === "application/x-font-ttf" || normalized === "application/x-font-opentype";
}

/** 从文件名扩展名推断字体 MIME；认不出来返回 null。 */
export function fontMimeFromFileName(name: string): string | null {
  const match = /\.([a-z0-9]+)$/i.exec(name || "");
  if (!match) return null;
  return EXTENSION_MIME[match[1].toLowerCase()] ?? null;
}

/** @font-face 里 src 的 format() 提示，用错格式浏览器会跳过该 src。 */
export function fontFormatHint(format: FontFormat | null): string | null {
  return format ? FORMAT_HINT[format] : null;
}

/** 按扩展名给 Blob/File 补 MIME；已经有合法字体 MIME 时原样返回。 */
export function withFontMime<T extends Blob>(blob: T, fileName: string): Blob {
  if (isFontMimeType(blob.type)) return blob;
  const mime = fontMimeFromFileName(fileName);
  if (!mime) return blob;
  if (typeof File === "undefined") {
    // 没有 File 构造器时只能退回 Blob 的 type 重写（部分环境不支持，失败就放弃）。
    try {
      return new Blob([blob], { type: mime });
    } catch {
      return blob;
    }
  }
  return new File([blob], fileName || "font", { type: mime });
}

function base64Head(dataUrl: string, byteCount: number): Uint8Array | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  if (!/;base64,/i.test(dataUrl.slice(0, comma + 8))) return null;
  const charCount = Math.ceil(byteCount / 3) * 4;
  try {
    const binary = atob(dataUrl.slice(comma + 1, comma + 1 + charCount));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** 用文件头魔数嗅探字体真实格式。 */
export function sniffFontFormat(dataUrl: string): FontFormat | null {
  const head = base64Head(dataUrl, 4);
  if (!head || head.length < 4) return null;
  const tag = String.fromCharCode(head[0], head[1], head[2], head[3]);
  if (tag === "wOFF") return "woff";
  if (tag === "wOF2") return "woff2";
  if (tag === "OTTO") return "opentype";
  if (tag === "ttcf") return "collection";
  if (tag === "true" || tag === "\u0000\u0001\u0000\u0000") return "truetype";
  return null;
}

/**
 * 修好字体 data URL 的 MIME：坏掉的（application/octet-stream）按魔数换成真实类型。
 * 认不出来时返回原值，不做破坏性改动。
 */
export function repairFontDataUrl(dataUrl: string): string {
  const match = /^data:([^;,]+)((?:;[^,]*)?),/i.exec(dataUrl);
  if (!match) return dataUrl;
  if (isFontMimeType(match[1])) return dataUrl;
  const format = sniffFontFormat(dataUrl);
  if (!format) return dataUrl;
  return `data:${FORMAT_MIME[format]}${match[2]},` + dataUrl.slice(match[0].length);
}

/** 这个 data URL 是不是浏览器能加载的字体。 */
export function isUsableFontDataUrl(dataUrl: string | null | undefined): boolean {
  if (!dataUrl) return false;
  const match = /^data:([^;,]+)/i.exec(dataUrl);
  if (match && !isFontMimeType(match[1])) return false;
  return sniffFontFormat(dataUrl) !== null;
}
