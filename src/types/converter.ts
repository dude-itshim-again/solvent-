export type InputKind = "file" | "clipboard-text" | "clipboard-image";

export interface ActiveInput {
  kind: InputKind;
  /** Real filesystem path for dropped files, or `clipboard:text:...` / `clipboard:image:...` */
  payloadPath: string;
  /** Display label inside the center drop zone */
  displayName: string;
  /** Normalized lowercase extension without leading dot (e.g., "png", "md", "csv") */
  extension: string;
}

export interface UrlDownloadInput {
  url: string;
  domainBadge: string;
  hasPlaylistParam: boolean;
  isPlaylist: boolean;
}

export interface WheelSlice {
  id: string;
  label: string;
  targetFormat: string;
  category: "image" | "document" | "data" | "media" | "download";
}

export type OutputFolderMode = "pinned" | "ask";

export interface ConversionProgressPayload {
  inputPath: string;
  targetFormat: string;
  stage: string;
  percent: number;
}

export interface ConversionCompletePayload {
  inputPath: string;
  outputPath: string;
  targetFormat: string;
}

export interface ConversionErrorPayload {
  inputPath: string;
  targetFormat: string;
  error: string;
}

export interface BatchProgressPayload {
  completed: number;
  total: number;
  failed: number;
  current_file: string;
}

export interface PlaylistProgressPayload {
  current: number;
  total: number;
}
