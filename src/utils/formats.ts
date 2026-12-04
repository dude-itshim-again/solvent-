import { ActiveInput, WheelSlice } from "../types/converter";

const IMAGE_TARGETS: WheelSlice[] = [
  { id: "png", label: "PNG", targetFormat: "png", category: "image" },
  { id: "jpg", label: "JPG", targetFormat: "jpg", category: "image" },
  { id: "webp", label: "WEBP", targetFormat: "webp", category: "image" },
  { id: "bmp", label: "BMP", targetFormat: "bmp", category: "image" },
  { id: "ico", label: "ICO", targetFormat: "ico", category: "image" },
  { id: "tiff", label: "TIFF", targetFormat: "tiff", category: "image" },
  { id: "pdf", label: "PDF", targetFormat: "pdf", category: "document" },
  { id: "mp4", label: "MP4", targetFormat: "mp4", category: "media" },
];

const VIDEO_TARGETS: WheelSlice[] = [
  { id: "mp3", label: "MP3", targetFormat: "mp3", category: "media" },
  { id: "wav", label: "WAV", targetFormat: "wav", category: "media" },
  { id: "gif", label: "GIF", targetFormat: "gif", category: "image" },
  { id: "mkv", label: "MKV", targetFormat: "mkv", category: "media" },
  { id: "mp4", label: "MP4", targetFormat: "mp4", category: "media" },
  { id: "webm", label: "WEBM", targetFormat: "webm", category: "media" },
  { id: "aac", label: "AAC", targetFormat: "aac", category: "media" },
  { id: "flac", label: "FLAC", targetFormat: "flac", category: "media" },
];

const AUDIO_TARGETS: WheelSlice[] = [
  { id: "mp3", label: "MP3", targetFormat: "mp3", category: "media" },
  { id: "wav", label: "WAV", targetFormat: "wav", category: "media" },
  { id: "flac", label: "FLAC", targetFormat: "flac", category: "media" },
  { id: "aac", label: "AAC", targetFormat: "aac", category: "media" },
  { id: "m4a", label: "M4A", targetFormat: "m4a", category: "media" },
  { id: "ogg", label: "OGG", targetFormat: "ogg", category: "media" },
  { id: "mkv", label: "MKV", targetFormat: "mkv", category: "media" },
  { id: "mp4", label: "MP4", targetFormat: "mp4", category: "media" },
];

const DATA_TARGETS: WheelSlice[] = [
  { id: "csv", label: "CSV", targetFormat: "csv", category: "data" },
  { id: "json", label: "JSON", targetFormat: "json", category: "data" },
  { id: "xlsx", label: "XLSX", targetFormat: "xlsx", category: "data" },
];

const DOC_TARGETS: WheelSlice[] = [
  { id: "docx", label: "DOCX", targetFormat: "docx", category: "document" },
  { id: "html", label: "HTML", targetFormat: "html", category: "document" },
  { id: "md", label: "MD", targetFormat: "md", category: "document" },
  { id: "txt", label: "TXT", targetFormat: "txt", category: "document" },
  { id: "epub", label: "EPUB", targetFormat: "epub", category: "document" },
  { id: "rtf", label: "RTF", targetFormat: "rtf", category: "document" },
  { id: "odt", label: "ODT", targetFormat: "odt", category: "document" },
  { id: "tex", label: "TEX", targetFormat: "tex", category: "document" },
];

export const DOWNLOAD_SLICES: WheelSlice[] = [
  { id: "mp4_best", label: "MP4 Best", targetFormat: "mp4_best", category: "download" },
  { id: "mp4_1080", label: "MP4 1080p", targetFormat: "mp4_1080", category: "download" },
  { id: "mp3", label: "MP3", targetFormat: "mp3", category: "download" },
  { id: "wav", label: "WAV", targetFormat: "wav", category: "download" },
  { id: "gif", label: "GIF", targetFormat: "gif", category: "download" },
  { id: "thumbnail", label: "Thumb JPG", targetFormat: "thumbnail", category: "download" },
];

export function parseClipboardUrl(rawText: string): {
  url: string;
  domainBadge: string;
  hasPlaylistParam: boolean;
  isPlaylist: boolean;
} | null {
  let trimmed = rawText.trim();
  if (
    (trimmed.startsWith("<") && trimmed.endsWith(">")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return null;

    let domainBadge = host;
    if (host === "music.youtube.com") {
      domainBadge = "YT Music";
    } else if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
      domainBadge = "YouTube";
    } else if (host.includes("pinterest.") || host === "pin.it") {
      domainBadge = "Pinterest";
    } else if (host === "instagram.com" || host.endsWith(".instagram.com")) {
      domainBadge = "Instagram";
    } else if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
      domainBadge = "X";
    } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      domainBadge = "TikTok";
    } else if (host === "reddit.com" || host.endsWith(".reddit.com") || host === "redd.it") {
      domainBadge = "Reddit";
    } else if (host === "vimeo.com") {
      domainBadge = "Vimeo";
    } else if (host === "soundcloud.com") {
      domainBadge = "SoundCloud";
    }

    const hasListQuery = parsed.searchParams.has("list") || /[?&]list=/i.test(trimmed);
    const isDedicatedPlaylist = parsed.pathname.toLowerCase().includes("/playlist");
    const hasPlaylistParam = hasListQuery || isDedicatedPlaylist;

    return {
      url: parsed.toString(),
      domainBadge,
      hasPlaylistParam,
      isPlaylist: isDedicatedPlaylist,
    };
  } catch {
    return null;
  }
}

export const PLACEHOLDER_SLICES: WheelSlice[] = [
  { id: "png", label: "PNG", targetFormat: "png", category: "image" },
  { id: "jpg", label: "JPG", targetFormat: "jpg", category: "image" },
  { id: "pdf", label: "PDF", targetFormat: "pdf", category: "document" },
  { id: "docx", label: "DOCX", targetFormat: "docx", category: "document" },
  { id: "csv", label: "CSV", targetFormat: "csv", category: "data" },
  { id: "json", label: "JSON", targetFormat: "json", category: "data" },
  { id: "xlsx", label: "XLSX", targetFormat: "xlsx", category: "data" },
  { id: "mp3", label: "MP3", targetFormat: "mp3", category: "media" },
];

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "ico", "tiff", "tif", "gif"]);
const VIDEO_EXTS = new Set(["mp4", "mkv", "mov", "avi", "webm"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "flac", "aac", "m4a", "ogg"]);
const DATA_EXTS = new Set(["csv", "json", "xlsx", "xls", "xlsm", "ods"]);
const DOC_EXTS = new Set(["md", "markdown", "html", "htm", "rtf", "epub", "txt", "docx", "odt", "tex", "log"]);

export function extractExtension(path: string): string {
  const filename = path.split(/[\\/]/).pop() ?? "";
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

export function extractFilename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function isCompatibleTarget(sourceExt: string, targetFormat: string): boolean {
  const src = sourceExt.toLowerCase();
  const tgt = targetFormat.toLowerCase();
  if (!src || !tgt || src === tgt) return false;

  if (IMAGE_EXTS.has(src)) {
    if (src === "gif") {
      return IMAGE_TARGETS.some((s) => s.targetFormat === tgt);
    }
    return tgt !== "mp4" && IMAGE_TARGETS.some((s) => s.targetFormat === tgt);
  }
  if (VIDEO_EXTS.has(src)) {
    return VIDEO_TARGETS.some((s) => s.targetFormat === tgt);
  }
  if (AUDIO_EXTS.has(src)) {
    return AUDIO_TARGETS.some((s) => s.targetFormat === tgt);
  }
  if (DATA_EXTS.has(src)) {
    return DATA_TARGETS.some((s) => s.targetFormat === tgt);
  }
  if (DOC_EXTS.has(src)) {
    return DOC_TARGETS.some((s) => s.targetFormat === tgt);
  }
  return false;
}

export function getValidTargetsForExtension(ext: string): WheelSlice[] {
  const normalized = ext.toLowerCase();
  if (!normalized) return [];

  let pool: WheelSlice[];
  if (IMAGE_EXTS.has(normalized)) {
    pool =
      normalized === "gif"
        ? IMAGE_TARGETS
        : IMAGE_TARGETS.filter((s) => s.targetFormat !== "mp4");
  } else if (VIDEO_EXTS.has(normalized)) {
    pool = VIDEO_TARGETS;
  } else if (AUDIO_EXTS.has(normalized)) {
    pool = AUDIO_TARGETS;
  } else if (DATA_EXTS.has(normalized)) {
    pool = DATA_TARGETS;
  } else {
    pool = DOC_TARGETS;
  }

  return pool.filter(
    (slice) =>
      slice.targetFormat !== normalized &&
      !(normalized === "jpeg" && slice.targetFormat === "jpg")
  );
}

/**
 * Populates up to 8 dynamic outer wheel slices across all queued files.
 * For homogeneous batches, preserves the category's full 8-slice layout;
 * for mixed batches, ranks targets by how many queued files they apply to
 * while ensuring each file category in the queue gets representation.
 */
export function getSlicesForQueue(items: ActiveInput[]): WheelSlice[] {
  if (items.length === 0) return PLACEHOLDER_SLICES;

  const uniqueExts = Array.from(
    new Set(items.map((i) => i.extension.toLowerCase()).filter(Boolean))
  );
  if (uniqueExts.length === 0) return PLACEHOLDER_SLICES;

  if (uniqueExts.length === 1) {
    const singleList = getValidTargetsForExtension(uniqueExts[0]);
    const padded = [...singleList];
    const extras = [...IMAGE_TARGETS, ...DOC_TARGETS, ...DATA_TARGETS, ...VIDEO_TARGETS];
    for (const extra of extras) {
      if (padded.length >= 8) break;
      if (
        extra.targetFormat !== uniqueExts[0] &&
        !padded.some((s) => s.targetFormat === extra.targetFormat)
      ) {
        padded.push(extra);
      }
    }
    return padded.slice(0, 8);
  }

  // Mixed queue: score all valid targets across queued items and interleave categories
  const scoreMap = new Map<string, { slice: WheelSlice; count: number }>();
  const perExtLists = uniqueExts.map((ext) => getValidTargetsForExtension(ext));

  for (const item of items) {
    for (const slice of getValidTargetsForExtension(item.extension)) {
      const existing = scoreMap.get(slice.targetFormat);
      if (existing) {
        existing.count += 1;
      } else {
        scoreMap.set(slice.targetFormat, { slice, count: 1 });
      }
    }
  }

  // Round-robin pick first so every file type in a mixed queue has valid targets on the wheel
  const chosen: WheelSlice[] = [];
  const maxLen = Math.max(...perExtLists.map((l) => l.length), 0);
  for (let round = 0; round < maxLen && chosen.length < 8; round++) {
    for (const list of perExtLists) {
      if (chosen.length >= 8) break;
      const candidate = list[round];
      if (candidate && !chosen.some((s) => s.targetFormat === candidate.targetFormat)) {
        chosen.push(candidate);
      }
    }
  }

  if (chosen.length < 8) {
    const remaining = Array.from(scoreMap.values())
      .sort((a, b) => b.count - a.count)
      .map((entry) => entry.slice);
    for (const slice of remaining) {
      if (chosen.length >= 8) break;
      if (!chosen.some((s) => s.targetFormat === slice.targetFormat)) {
        chosen.push(slice);
      }
    }
  }

  return chosen.slice(0, 8);
}

export function countCompatibleFiles(items: ActiveInput[], targetFormat: string): number {
  return items.filter((item) => isCompatibleTarget(item.extension, targetFormat)).length;
}

/**
 * Converts raw RGBA bytes from Tauri's clipboard Image into a base64-encoded PNG string.
 */
export async function rgbaToBase64Png(
  rgba: Uint8Array,
  width: number,
  height: number
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to acquire 2D canvas context for clipboard image");
  }
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error("Canvas PNG encoding failed"));
    }, "image/png");
  });

  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
