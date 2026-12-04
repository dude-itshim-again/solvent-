import { Check } from "lucide-react";
import type { ReactNode } from "react";
import logoImg from "../../logo.jpg";
import type { DialSource, DialState, DialTarget } from "./types";

interface DialCenterProps {
  state: DialState;
  active: DialTarget | null;
  queuedCount: number;
  onRunQueue: () => void;
  onOpenFolder: () => void;
  onPlaylistChange?: (playlist: boolean) => void;
  onReset?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function describe(source: DialSource): string {
  switch (source.kind) {
    case "files":
      return source.count === 1 && source.label ? source.label : plural(source.count, "file");
    case "text":
    case "image":
      return source.label;
    case "url":
      return source.domain;
  }
}

function Headline({ children }: { children: string }) {
  const compact = children.length <= 5;
  return (
    <h1
      className={`m-0 whitespace-nowrap font-medium leading-none text-white ${
        compact ? "pl-[0.14em] text-[36px] tracking-[0.14em]" : "pl-[0.18em] text-[21px] tracking-[0.18em]"
      }`}
    >
      {children}
    </h1>
  );
}

function Subtitle({ children }: { children: ReactNode }) {
  return <p className="m-0 mt-3 max-w-[180px] truncate text-[12px] leading-4 text-white/50">{children}</p>;
}

function PrimaryButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="pointer-events-auto mt-4 rounded-full border-0 bg-white px-4 py-1.5 text-[12px] font-semibold text-[#0A0A0E] outline-none transition-shadow duration-300 hover:shadow-[0_0_18px_rgba(255,255,255,0.55)] focus-visible:shadow-[0_0_0_3px_rgba(255,255,255,0.35)]"
    >
      {children}
    </button>
  );
}

function QuietButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="pointer-events-auto mt-2 rounded-full border-0 bg-transparent px-3 py-0.5 text-[11px] text-white/40 outline-none transition-colors hover:text-white focus-visible:ring-1 focus-visible:ring-white/60"
    >
      {children}
    </button>
  );
}

function PlaylistToggle({ playlist, onChange }: { playlist: boolean; onChange: (playlist: boolean) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="What to download"
      className="pointer-events-auto mt-3 flex rounded-full border border-solid border-white/10 bg-black/45 p-0.5"
    >
      {[false, true].map((value) => (
        <button
          key={String(value)}
          type="button"
          role="radio"
          aria-checked={playlist === value}
          onClick={() => onChange(value)}
          className={`rounded-full border-0 px-3 py-1 text-[11px] font-medium outline-none transition-colors duration-300 focus-visible:ring-1 focus-visible:ring-white/70 ${
            playlist === value ? "bg-white text-[#0A0A0E]" : "bg-transparent text-white/50 hover:text-white"
          }`}
        >
          {value ? "Playlist" : "Single"}
        </button>
      ))}
    </div>
  );
}

function content(props: DialCenterProps): ReactNode {
  const { state, active, queuedCount } = props;

  switch (state.phase) {
    case "idle":
      return (
        <>
          <div className="relative flex items-center justify-center">
            <div
              aria-hidden
              className="pointer-events-none absolute -inset-2 rounded-full bg-white/15 blur-xl"
            />
            <img
              src={logoImg}
              alt="Solvent"
              className="relative w-16 h-16 object-contain rounded-full drop-shadow-[0_0_16px_rgba(255,255,255,0.28)]"
            />
          </div>
          {(active || queuedCount > 0) && (
            <Subtitle>
              {queuedCount > 0
                ? `${plural(queuedCount, "format")} queued`
                : `${active?.label} · Drop files`}
            </Subtitle>
          )}
        </>
      );

    case "dragging":
      return (
        <>
          <Headline>RELEASE</Headline>
          <Subtitle>to add your files</Subtitle>
        </>
      );

    case "ready": {
      const { source } = state;
      const verb = source.kind === "url" ? "Download" : "Convert";
      return (
        <>
          <Headline>{active?.label ?? "NO MATCH"}</Headline>
          <Subtitle>{describe(source)}</Subtitle>
          {source.kind === "url" && source.hasPlaylistParam !== false && props.onPlaylistChange && (
            <PlaylistToggle playlist={source.playlist} onChange={props.onPlaylistChange} />
          )}
          {queuedCount > 0 ? (
            <PrimaryButton onClick={props.onRunQueue}>
              {verb} {plural(queuedCount, "format")}
            </PrimaryButton>
          ) : (
            props.onReset && <QuietButton onClick={props.onReset}>Clear</QuietButton>
          )}
        </>
      );
    }

    case "working": {
      const verb = state.source.kind === "url" ? "Downloading" : "Converting to";
      return (
        <>
          <p className="m-0 text-[44px] font-light leading-none tabular-nums text-white">
            {state.progress === null ? (active?.label ?? "…") : `${Math.round(Math.min(Math.max(state.progress, 0), 100))}%`}
          </p>
          <Subtitle>
            {verb} {active?.label}
          </Subtitle>
          {state.detail && <p className="m-0 max-w-[180px] truncate text-[11px] leading-4 text-white/35">{state.detail}</p>}
          {props.onCancel && <QuietButton onClick={props.onCancel}>Cancel</QuietButton>}
        </>
      );
    }

    case "done":
      return (
        <>
          <Check size={26} strokeWidth={1.5} className="mb-2 text-emerald-300" aria-hidden="true" />
          <Headline>DONE</Headline>
          <Subtitle>{state.detail ?? "Saved to your output folder"}</Subtitle>
          <PrimaryButton onClick={props.onOpenFolder}>Open Folder</PrimaryButton>
          {props.onReset && <QuietButton onClick={props.onReset}>Start over</QuietButton>}
        </>
      );

    case "error": {
      const retry = props.onRetry ?? props.onReset;
      return (
        <>
          <Headline>FAILED</Headline>
          <p className="m-0 mt-3 line-clamp-3 max-w-[180px] break-words text-[12px] leading-4 text-white/60">{state.message}</p>
          {retry && <PrimaryButton onClick={retry}>Try again</PrimaryButton>}
        </>
      );
    }
  }
}

export function DialCenter(props: DialCenterProps) {
  const { state, active } = props;
  // Replays the swap animation when the phase or lit target changes, not on each progress tick.
  const swapKey = `${state.phase}:${active?.id ?? ""}`;

  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
      <div key={swapKey} aria-live={state.phase === "working" ? "off" : "polite"} className="sd-swap flex w-[210px] flex-col items-center">
        {content(props)}
      </div>
    </div>
  );
}
