import {
  Aperture,
  AudioLines,
  Braces,
  Camera,
  Clapperboard,
  Disc3,
  FileCode,
  FileSpreadsheet,
  FileText,
  FileType,
  Film,
  Frame,
  Hash,
  Headphones,
  Image as ImageIcon,
  Images,
  Layers,
  Music,
  Shapes,
  Table,
  Text,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { DialTarget, Tone } from "./types";

const target = (id: string, icon: LucideIcon, tone: Tone, label = id.toUpperCase()): DialTarget => ({
  id,
  label,
  icon,
  tone,
});

export const IDLE_TARGETS: DialTarget[] = [
  target("mp3", Music, "media"),
  target("mp4", Film, "media"),
  target("pdf", FileText, "document"),
  target("docx", FileType, "document"),
  target("csv", Table, "document"),
  target("png", ImageIcon, "image"),
  target("jpg", Camera, "image"),
  target("webp", Aperture, "image"),
];

export const MEDIA_TARGETS: DialTarget[] = [
  target("mp3", Music, "media"),
  target("wav", AudioLines, "media"),
  target("flac", Disc3, "media"),
  target("aac", Headphones, "media"),
  target("mp4", Film, "media"),
  target("mkv", Clapperboard, "media"),
  target("webm", Video, "media"),
  target("gif", Images, "image"),
];

export const DOCUMENT_TARGETS: DialTarget[] = [
  target("docx", FileType, "document"),
  target("txt", Text, "document"),
  target("md", Hash, "document"),
  target("html", FileCode, "document"),
  target("epub", FileText, "document"),
  target("rtf", FileText, "document"),
  target("csv", Table, "document"),
  target("json", Braces, "document"),
];

export const CLIPBOARD_TEXT_TARGETS: DialTarget[] = [
  target("docx", FileType, "document"),
  target("pdf", FileText, "document"),
  target("txt", Text, "document"),
  target("md", Hash, "document"),
  target("html", FileCode, "document"),
];

export const DATA_TARGETS: DialTarget[] = [
  target("csv", Table, "document"),
  target("json", Braces, "document"),
  target("xlsx", FileSpreadsheet, "document"),
];

export const IMAGE_TARGETS: DialTarget[] = [
  target("png", ImageIcon, "image"),
  target("jpg", Camera, "image"),
  target("webp", Aperture, "image"),
  target("ico", Layers, "image"),
  target("gif", Images, "image"),
  target("bmp", Frame, "image"),
  target("tiff", Shapes, "image"),
  target("pdf", FileText, "document"),
];

export const CLIPBOARD_IMAGE_TARGETS: DialTarget[] = [
  target("png", ImageIcon, "image"),
  target("jpg", Camera, "image"),
  target("webp", Aperture, "image"),
  target("pdf", FileText, "document"),
  target("ico", Layers, "image"),
];

/** Target ids aligned with Rust `download_media` (`downloader.rs`). */
export const URL_TARGETS: DialTarget[] = [
  target("mp4_best", Film, "media", "MP4"),
  target("mp4_1080", Clapperboard, "media", "1080P"),
  target("mp3", Music, "media", "MP3"),
  target("wav", AudioLines, "media", "WAV"),
  target("gif", Images, "image", "GIF"),
  target("thumbnail", Camera, "image", "THUMB"),
];

const MEDIA_EXT = /\.(mp3|wav|flac|aac|m4a|ogg|opus|mp4|mkv|mov|avi|webm)$/i;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|tiff?|ico)$/i;
const DATA_EXT = /\.(csv|json|xlsx|xls|xlsm|ods)$/i;

function isImageInput(input: string): boolean {
  return input.startsWith("clipboard:image:") || IMAGE_EXT.test(input);
}

function isDataInput(input: string): boolean {
  if (input.startsWith("clipboard:text:")) {
    const trimmed = input.slice("clipboard:text:".length).trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        JSON.parse(trimmed);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
  return DATA_EXT.test(input);
}

function isMediaInput(input: string): boolean {
  return MEDIA_EXT.test(input);
}

export function targetsFor(files: string[], url: string | null): DialTarget[] {
  if (files.length > 0) {
    if (files.length === 1 && files[0].startsWith("clipboard:image:")) {
      return CLIPBOARD_IMAGE_TARGETS;
    }
    if (files.length === 1 && files[0].startsWith("clipboard:text:") && !isDataInput(files[0])) {
      return CLIPBOARD_TEXT_TARGETS;
    }
    if (files.every(isMediaInput)) return MEDIA_TARGETS;
    if (files.every(isImageInput)) return IMAGE_TARGETS;
    if (files.every(isDataInput)) return DATA_TARGETS;
    if (files.every((file) => !isMediaInput(file) && !isImageInput(file))) return DOCUMENT_TARGETS;
    return IDLE_TARGETS;
  }
  return url ? URL_TARGETS : IDLE_TARGETS;
}

export function domainOf(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    if (host === "music.youtube.com") return "YT Music";
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") return "YouTube";
    if (host.includes("pinterest.") || host === "pin.it") return "Pinterest";
    if (host === "instagram.com" || host.endsWith(".instagram.com")) return "Instagram";
    if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") return "X";
    if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "TikTok";
    if (host === "reddit.com" || host.endsWith(".reddit.com") || host === "redd.it") return "Reddit";
    if (host === "vimeo.com") return "Vimeo";
    if (host === "soundcloud.com") return "SoundCloud";
    return host;
  } catch {
    return url;
  }
}
