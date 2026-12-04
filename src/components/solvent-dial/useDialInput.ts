import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

interface DialInputHandlers {
  onStep: (direction: 1 | -1) => void;
  onEnter: (modifiers: { shift: boolean; command: boolean }) => void;
  onEscape: () => void;
}

const DETENT_PX = 50;
const MIN_STEP_MS = 60;
const IDLE_RESET_MS = 200;

/** Scroll wheel / trackpad detents plus keyboard control for the dial. */
export function useDialInput(ref: RefObject<HTMLElement | null>, handlers: DialInputHandlers) {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    let travel = 0;
    let lastEvent = 0;
    let lastStep = 0;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return; // pinch-zoom gesture
      event.preventDefault();

      const raw =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      const pixels = raw * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 400 : 1);

      if (event.timeStamp - lastEvent > IDLE_RESET_MS || Math.sign(pixels) !== Math.sign(travel)) {
        travel = 0;
      }
      lastEvent = event.timeStamp;
      travel += pixels;

      if (Math.abs(travel) < DETENT_PX) return;
      if (event.timeStamp - lastStep >= MIN_STEP_MS) {
        latest.current.onStep(travel > 0 ? 1 : -1);
        lastStep = event.timeStamp;
      }
      travel = 0;
    };

    // Native listener: React's onWheel is passive and can't preventDefault.
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [ref]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;

      switch (event.key) {
        case "Enter": {
          // Close, folder, pill and center buttons keep their native Enter behavior.
          const control = target?.closest("button, input, textarea, select");
          if (control && !control.hasAttribute("data-sd-node")) return;
          event.preventDefault();
          if (!event.repeat) {
            latest.current.onEnter({
              shift: event.shiftKey,
              command: event.ctrlKey || event.metaKey,
            });
          }
          break;
        }
        case "ArrowRight":
        case "ArrowDown":
          event.preventDefault();
          latest.current.onStep(1);
          break;
        case "ArrowLeft":
        case "ArrowUp":
          event.preventDefault();
          latest.current.onStep(-1);
          break;
        case "Escape":
          latest.current.onEscape();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
