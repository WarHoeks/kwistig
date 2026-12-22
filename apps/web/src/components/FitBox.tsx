import { useLayoutEffect, useRef, type ReactNode } from "react";

const MIN_ZOOM = 0.4;
const STEP = 0.04;
// A few px of slack, so the correct option's slight scale-up at reveal doesn't trigger a shrink.
const SLACK = 6;

/**
 * Fills the space it is given and shrinks its content (CSS zoom, so text reflows)
 * until it fits without overflowing. Refits when `fitKey` changes or the box resizes.
 */
export function FitBox({ children, fitKey, className = "" }: { children: ReactNode; fitKey: string; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content) return;
    const fit = () => {
      let zoom = 1;
      content.style.zoom = "1";
      while (box.scrollHeight > box.clientHeight + SLACK && zoom > MIN_ZOOM) {
        zoom = Math.max(MIN_ZOOM, zoom - STEP);
        content.style.zoom = String(zoom);
      }
    };
    fit();
    let lastH = box.clientHeight;
    const ro = new ResizeObserver(() => {
      if (box.clientHeight !== lastH) {
        lastH = box.clientHeight;
        fit();
      }
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [fitKey]);

  return (
    <div ref={outer} className={`min-h-0 overflow-hidden ${className}`}>
      <div ref={inner} className="px-7 py-3">
        {children}
      </div>
    </div>
  );
}
