import { FolderOpen, X } from "lucide-react";

interface DialControlsProps {
  onClose: () => void;
  onOutputFolder: () => void;
}

const BUTTON =
  "absolute left-1/2 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full border-0 bg-transparent p-0 text-white/45 outline-none transition-colors duration-200 hover:bg-white/10 hover:text-white focus-visible:ring-1 focus-visible:ring-white/60";

/** Close at 12 o'clock, output folder at 6 o'clock, both inside the silhouette. */
export function DialControls({ onClose, onOutputFolder }: DialControlsProps) {
  return (
    <>
      <button type="button" aria-label="Close" className={`${BUTTON} top-3`} onClick={onClose}>
        <X size={15} strokeWidth={1.5} aria-hidden="true" />
      </button>
      <button type="button" aria-label="Output folder" className={`${BUTTON} bottom-3`} onClick={onOutputFolder}>
        <FolderOpen size={15} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </>
  );
}
