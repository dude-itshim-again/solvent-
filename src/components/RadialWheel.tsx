import React from "react";
import {
  ActiveInput,
  OutputFolderMode,
  UrlDownloadInput,
  WheelSlice,
} from "../types/converter";
import { countCompatibleFiles, extractFilename } from "../utils/formats";

interface RadialWheelProps {
  slices: WheelSlice[];
  queue: ActiveInput[];
  urlInput: UrlDownloadInput | null;
  multiTargetMode: boolean;
  selectedTargets: string[];
  isDragOver: boolean;
  isConverting: boolean;
  progressPercent: number;
  progressStage: string;
  batchCompleted: number;
  batchTotal: number;
  playlistCurrent: number;
  playlistTotal: number;
  statusMessage: string | null;
  statusType: "idle" | "success" | "error";
  canOpenFolderOnStatus: boolean;
  outputMode: OutputFolderMode;
  pinnedFolder: string;
  onSliceClick: (slice: WheelSlice, shiftKey: boolean) => void;
  onCenterConvertClick: () => void;
  onClearQueue: () => void;
  onToggleMultiTargetMode: () => void;
  onTogglePlaylistMode: (isPlaylist: boolean) => void;
  onToggleOutputMode: () => void;
  onPickOutputFolder: () => void;
  onRefreshClipboard: () => void;
  onPasteLink: () => void;
  onOpenOutputFolder: () => void;
  onClearStatus: () => void;
  onHideWheel: () => void;
}

const CENTER = 230;
const INNER_R = 76;
const OUTER_R = 192;
const GAP_DEG = 2.6;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeAnnularSlice(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number
): string {
  const outerStart = polarToCartesian(cx, cy, outerR, startDeg);
  const outerEnd = polarToCartesian(cx, cy, outerR, endDeg);
  const innerEnd = polarToCartesian(cx, cy, innerR, endDeg);
  const innerStart = polarToCartesian(cx, cy, innerR, startDeg);
  const largeArc = endDeg - startDeg <= 180 ? "0" : "1";

  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

export const RadialWheel: React.FC<RadialWheelProps> = ({
  slices,
  queue,
  urlInput,
  multiTargetMode,
  selectedTargets,
  isDragOver,
  isConverting,
  progressPercent,
  progressStage,
  batchCompleted,
  batchTotal,
  playlistCurrent,
  playlistTotal,
  statusMessage,
  statusType,
  canOpenFolderOnStatus,
  outputMode,
  pinnedFolder,
  onSliceClick,
  onCenterConvertClick,
  onClearQueue,
  onToggleMultiTargetMode,
  onTogglePlaylistMode,
  onToggleOutputMode,
  onPickOutputFolder,
  onRefreshClipboard,
  onPasteLink,
  onOpenOutputFolder,
  onClearStatus,
  onHideWheel,
}) => {
  const isUrlMode = urlInput !== null && queue.length === 0;
  const sliceCount = Math.max(slices.length, 1);
  const stepDeg = 360 / sliceCount;
  const ringRadius = 64;
  const centerCircumference = 2 * Math.PI * ringRadius;
  const clampedPercent = Math.max(0, Math.min(100, progressPercent));
  const strokeDashoffset =
    centerCircumference - (clampedPercent / 100) * centerCircumference;

  const hasInput = queue.length > 0 || isUrlMode;
  const readyToRunMulti =
    !isUrlMode &&
    queue.length > 0 &&
    !isConverting &&
    selectedTargets.length > 0 &&
    statusType === "idle";
  const shortFolder = extractFilename(pinnedFolder) || "Downloads";

  const uniqueExts = Array.from(
    new Set(queue.map((item) => item.extension.toUpperCase()).filter(Boolean))
  );
  const extSummary =
    uniqueExts.length <= 3
      ? uniqueExts.join(", ")
      : `${uniqueExts.slice(0, 2).join(", ")} +${uniqueExts.length - 2}`;

  const centerCircleClass = isDragOver
    ? "fill-sky-950/95 stroke-sky-400 transition-colors duration-200"
    : statusType === "success"
      ? "fill-emerald-950/95 stroke-emerald-400 transition-colors duration-300"
      : statusType === "error"
        ? "fill-rose-950/95 stroke-rose-400 transition-colors duration-200"
        : isUrlMode
          ? "fill-slate-950/95 stroke-violet-400/75 transition-colors duration-200"
          : readyToRunMulti
            ? "fill-sky-950/95 stroke-sky-400 hover:fill-sky-900/95 transition-colors duration-150 cursor-pointer"
            : "fill-slate-950/95 stroke-slate-600/60 transition-colors duration-200";

  return (
    <div className="relative w-[460px] h-[460px] flex items-center justify-center bg-transparent">
      <svg
        width="460"
        height="460"
        viewBox="0 0 460 460"
        className="overflow-visible drop-shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
      >
        {/* Subtle outer halo ring (draggable region when grabbing rim) */}
        <circle
          cx={CENTER}
          cy={CENTER}
          r={202}
          fill="rgba(15, 23, 42, 0.72)"
          stroke={
            isDragOver
              ? "#38bdf8"
              : statusType === "success"
                ? "rgba(52, 211, 153, 0.55)"
                : isUrlMode
                  ? "rgba(167, 139, 250, 0.4)"
                  : "rgba(148, 163, 184, 0.25)"
          }
          strokeWidth={isDragOver ? 2.5 : 1.5}
          data-tauri-drag-region
        />

        {/* Dynamic Outer Format Slices (8 for files, 6 for URL download mode) */}
        {slices.map((slice, index) => {
          const startDeg = index * stepDeg - stepDeg / 2 + GAP_DEG / 2;
          const endDeg = (index + 1) * stepDeg - stepDeg / 2 - GAP_DEG / 2;
          const midDeg = (startDeg + endDeg) / 2;
          const labelPos = polarToCartesian(
            CENTER,
            CENTER,
            (INNER_R + OUTER_R) / 2,
            midDeg
          );
          const pathData = describeAnnularSlice(
            CENTER,
            CENTER,
            INNER_R,
            OUTER_R,
            startDeg,
            endDeg
          );

          const compatibleCount = isUrlMode
            ? 1
            : queue.length > 0
              ? countCompatibleFiles(queue, slice.targetFormat)
              : 0;
          const disabled = !hasInput || isConverting || compatibleCount === 0;
          const isSelected = !isUrlMode && selectedTargets.includes(slice.targetFormat);

          return (
            <g
              key={`${slice.id}-${index}`}
              onClick={(e) => !disabled && onSliceClick(slice, e.shiftKey)}
              className={
                disabled
                  ? "opacity-40 cursor-not-allowed"
                  : "cursor-pointer group"
              }
            >
              <path
                d={pathData}
                className={
                  disabled
                    ? "fill-slate-800/80 stroke-slate-600/30 transition-colors duration-150"
                    : isSelected
                      ? "fill-sky-500 stroke-sky-200 transition-colors duration-150"
                      : isUrlMode
                        ? "fill-slate-800/95 stroke-violet-400/35 group-hover:fill-violet-500/85 group-hover:stroke-violet-200 transition-colors duration-150"
                        : "fill-slate-800/95 stroke-slate-500/40 group-hover:fill-sky-500/85 group-hover:stroke-sky-300 transition-colors duration-150"
                }
                strokeWidth={isSelected ? 2 : 1.25}
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                className={
                  disabled
                    ? "fill-slate-400 text-[11px] font-semibold tracking-wide pointer-events-none"
                    : isSelected
                      ? "fill-slate-950 text-[11px] font-extrabold tracking-wide pointer-events-none"
                      : "fill-slate-100 group-hover:fill-slate-950 text-[11px] font-bold tracking-wide pointer-events-none"
                }
              >
                {isSelected ? `✓ ${slice.label}` : slice.label}
              </text>
            </g>
          );
        })}

        {/* Center Drop Zone / Multi-Target Trigger Circle */}
        <circle
          cx={CENTER}
          cy={CENTER}
          r={68}
          onClick={() => {
            if (readyToRunMulti) {
              onCenterConvertClick();
            }
          }}
          className={centerCircleClass}
          strokeWidth={
            statusType === "success" || statusType === "error" || readyToRunMulti
              ? 2.5
              : 2
          }
          {...(!readyToRunMulti ? { "data-tauri-drag-region": true } : {})}
        />

        {/* Green flash halo on conversion / download success */}
        {statusType === "success" && !isConverting && (
          <circle
            cx={CENTER}
            cy={CENTER}
            r={72}
            fill="none"
            stroke="rgba(52, 211, 153, 0.45)"
            strokeWidth={4}
            className="animate-pulse pointer-events-none"
          />
        )}

        {/* Live Circular SVG Progress Ring */}
        {isConverting && (
          <>
            <circle
              cx={CENTER}
              cy={CENTER}
              r={ringRadius}
              fill="none"
              stroke={isUrlMode ? "rgba(167, 139, 250, 0.2)" : "rgba(56, 189, 248, 0.16)"}
              strokeWidth={4}
            />
            <circle
              cx={CENTER}
              cy={CENTER}
              r={ringRadius}
              fill="none"
              stroke={isUrlMode ? "#a78bfa" : "#38bdf8"}
              strokeWidth={4}
              strokeLinecap="round"
              strokeDasharray={centerCircumference}
              strokeDashoffset={strokeDashoffset}
              transform={`rotate(-90 ${CENTER} ${CENTER})`}
              className="transition-[stroke-dashoffset] duration-150 ease-out"
            />
          </>
        )}
      </svg>

      {/* Center Drop Zone Overlay Content */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="w-[118px] h-[118px] rounded-full flex flex-col items-center justify-center text-center px-2">
          {isConverting ? (
            <>
              {isUrlMode && playlistTotal > 0 ? (
                <span className="text-[10px] font-semibold text-violet-300 tracking-wide tabular-nums">
                  {playlistCurrent} / {playlistTotal}
                </span>
              ) : batchTotal > 1 ? (
                <span className="text-[10px] font-semibold text-sky-300 tracking-wide tabular-nums">
                  {batchCompleted} / {batchTotal}
                </span>
              ) : null}
              <span
                className={`${isUrlMode ? "text-violet-300" : "text-sky-400"} text-lg font-bold leading-tight tabular-nums`}
              >
                {clampedPercent}%
              </span>
              <span className="text-[9.5px] text-slate-300 mt-0.5 line-clamp-2 leading-tight break-all">
                {progressStage || (isUrlMode ? "Downloading..." : "Converting...")}
              </span>
            </>
          ) : statusType === "success" && statusMessage ? (
            <>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                {isUrlMode ? "Downloaded" : "Converted"}
              </span>
              <span
                title={statusMessage}
                className="text-[10px] text-emerald-100 mt-0.5 break-words line-clamp-2 leading-tight"
              >
                {statusMessage}
              </span>
              <div className="pointer-events-auto flex items-center gap-1 mt-1.5">
                <button
                  type="button"
                  onClick={onOpenOutputFolder}
                  className="px-2 py-0.5 rounded-full bg-emerald-500/25 hover:bg-emerald-500/45 border border-emerald-400/60 text-[9px] font-semibold text-emerald-100 transition cursor-pointer"
                >
                  Open Folder
                </button>
                <button
                  type="button"
                  onClick={onClearStatus}
                  title="Dismiss"
                  className="px-1.5 py-0.5 rounded-full bg-slate-800/80 hover:bg-slate-700 border border-slate-600/60 text-[9px] text-slate-300 transition cursor-pointer"
                >
                  ×
                </button>
              </div>
            </>
          ) : statusType === "error" && statusMessage ? (
            <>
              <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400">
                Failed
              </span>
              <div
                title={statusMessage}
                className="pointer-events-auto select-text mt-1 max-h-[54px] w-full overflow-y-auto rounded bg-rose-950/80 border border-rose-500/40 px-1.5 py-0.5 text-[8.5px] text-rose-100 break-words leading-tight"
              >
                {statusMessage}
              </div>
              <div className="pointer-events-auto flex items-center gap-1 mt-1">
                {canOpenFolderOnStatus && (
                  <button
                    type="button"
                    onClick={onOpenOutputFolder}
                    className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-[9px] font-semibold text-emerald-100 transition cursor-pointer"
                  >
                    Folder
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClearStatus}
                  className="px-2 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-[9px] font-semibold text-rose-100 transition cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </>
          ) : isUrlMode && urlInput ? (
            <>
              <span className="px-2 py-0.5 rounded-full bg-violet-500/25 border border-violet-400/50 text-violet-200 text-[9.5px] font-bold tracking-wide max-w-full truncate">
                {urlInput.domainBadge}
              </span>
              {urlInput.hasPlaylistParam ? (
                <div className="pointer-events-auto mt-1 inline-flex items-center rounded-full bg-slate-900/90 border border-slate-700/80 p-0.5 text-[8.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => onTogglePlaylistMode(false)}
                    className={`px-1.5 py-0.5 rounded-full transition cursor-pointer ${
                      !urlInput.isPlaylist
                        ? "bg-violet-500 text-slate-950"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Single
                  </button>
                  <button
                    type="button"
                    onClick={() => onTogglePlaylistMode(true)}
                    className={`px-1.5 py-0.5 rounded-full transition cursor-pointer ${
                      urlInput.isPlaylist
                        ? "bg-violet-500 text-slate-950"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Playlist
                  </button>
                </div>
              ) : (
                <span
                  title={urlInput.url}
                  className="text-[9.5px] text-slate-300 mt-1 line-clamp-2 break-all leading-tight"
                >
                  {urlInput.url.replace(/^https?:\/\/(www\.)?/, "")}
                </span>
              )}
              <div className="pointer-events-auto flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={onRefreshClipboard}
                  className="text-[9px] text-violet-300 hover:text-violet-100 transition cursor-pointer"
                >
                  Paste
                </button>
                <span className="text-slate-600 text-[9px]">•</span>
                <button
                  type="button"
                  onClick={onClearQueue}
                  className="text-[9px] text-slate-400 hover:text-rose-300 transition cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </>
          ) : queue.length > 0 ? (
            <>
              <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-sky-300 text-[9.5px] font-bold uppercase tracking-wider max-w-full truncate">
                {queue.length === 1
                  ? queue[0].extension || "FILE"
                  : extSummary || "BATCH"}
              </span>
              <span className="text-[11px] text-slate-100 font-semibold mt-1 line-clamp-2 break-all leading-tight">
                {queue.length === 1
                  ? queue[0].displayName
                  : `${queue.length} files`}
              </span>
              {readyToRunMulti ? (
                <button
                  type="button"
                  onClick={onCenterConvertClick}
                  className="pointer-events-auto mt-1 px-2 py-0.5 rounded-full bg-sky-500 hover:bg-sky-400 text-[9.5px] font-bold text-slate-950 transition cursor-pointer shadow"
                >
                  Convert ({selectedTargets.length})
                </button>
              ) : (
                <span className="text-[9px] text-slate-400 mt-0.5">
                  {multiTargetMode ? "Select targets" : "Pick slice / +drop"}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClearQueue();
                }}
                className="pointer-events-auto mt-1 text-[9px] text-slate-400 hover:text-rose-300 transition cursor-pointer"
              >
                Clear
              </button>
            </>
          ) : (
            <>
              <span className="text-xs font-semibold text-slate-200">
                {isDragOver ? "Release to add" : "Drop files"}
              </span>
              <span className="text-[10px] text-slate-400 mt-1">
                or copy URL / img
              </span>
              <button
                type="button"
                onClick={onPasteLink}
                className="pointer-events-auto mt-1.5 px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-[9px] text-violet-300 border border-slate-600/60 transition cursor-pointer inline-flex items-center gap-1"
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
                Paste Link
              </button>
            </>
          )}
        </div>
      </div>

      {/* Subtle Paste Link Button on Upper-Left Rim */}
      <button
        type="button"
        onClick={onPasteLink}
        title="Paste URL from clipboard (Ctrl+V)"
        aria-label="Paste Link"
        className="absolute top-[52px] left-[42px] h-6 px-2 rounded-full bg-slate-900/85 hover:bg-slate-800 border border-slate-700/70 hover:border-violet-400/60 text-slate-300 hover:text-violet-200 flex items-center gap-1 text-[9.5px] font-medium shadow-md transition cursor-pointer"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
        <span>Paste Link</span>
      </button>

      {/* Subtle Close (×) Button on Upper-Right Rim */}
      <button
        type="button"
        onClick={onHideWheel}
        title="Hide wheel to tray (Esc or Alt+Space)"
        aria-label="Hide wheel"
        className="absolute top-[52px] right-[52px] w-6 h-6 rounded-full bg-slate-900/85 hover:bg-slate-800 border border-slate-700/70 hover:border-slate-500 text-slate-400 hover:text-slate-100 flex items-center justify-center text-xs leading-none shadow-md transition cursor-pointer"
      >
        ×
      </button>

      {/* Minimal Output & Multi-Target Pill at Bottom Edge */}
      <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/90 border border-slate-700/70 shadow-lg text-[10px] text-slate-200">
        <button
          type="button"
          onClick={onToggleOutputMode}
          title="Toggle Pinned Output Folder vs Ask Every Time"
          className={`px-1.5 py-0.5 rounded-full font-semibold transition cursor-pointer ${
            outputMode === "pinned"
              ? "bg-sky-500/25 text-sky-300 border border-sky-400/40"
              : "bg-amber-500/20 text-amber-300 border border-amber-400/40"
          }`}
        >
          {outputMode === "pinned" ? "Pinned" : "Ask"}
        </button>

        {outputMode === "pinned" && (
          <button
            type="button"
            onClick={onPickOutputFolder}
            title={pinnedFolder || "Choose output folder"}
            className="max-w-[110px] truncate text-slate-300 hover:text-white transition cursor-pointer"
          >
            {shortFolder}
          </button>
        )}

        {!isUrlMode && (
          <>
            <span className="h-3 w-px bg-slate-700/80" />
            <button
              type="button"
              onClick={onToggleMultiTargetMode}
              title="Multi-target mode (or Shift+Click slices, then Enter)"
              className={`px-1.5 py-0.5 rounded-full font-semibold transition cursor-pointer ${
                multiTargetMode
                  ? "bg-indigo-500/35 text-indigo-200 border border-indigo-400/60"
                  : "bg-slate-800 text-slate-400 border border-slate-700 hover:text-slate-200"
              }`}
            >
              Multi
            </button>
          </>
        )}
      </div>
    </div>
  );
};
