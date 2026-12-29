import { type PointerEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";

/** The dock's rows, scrolled by a slider on their right or the wheel. A finger on them drags the dock instead */
export default function DockScroll({
  bodyRef,
  children,
}: {
  bodyRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const sliderRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  /** The pointer on the slider, and how far down the thumb it is, from 0 to 1 */
  const press = useRef<null | { pointerId: number; grab: number }>(null);

  /** Shows the slider only if they overflow, its thumb as they are scrolled */
  const sync = () => {
    const [body, slider, thumb] = [bodyRef.current, sliderRef.current, thumbRef.current];
    if (body === null || slider === null || thumb === null) return;
    const { range, height, travel } = measure(body);
    slider.parentElement?.toggleAttribute("data-scrolls", range > 1);
    if (range <= 1) return;
    thumb.style.height = `${height}px`;
    thumb.style.top = `${(body.scrollTop / range) * travel}px`;
  };

  useEffect(() => {
    const { current: body } = bodyRef;
    if (body === null) return;
    const observer = new ResizeObserver(sync);
    observer.observe(body);
    if (body.firstElementChild !== null) observer.observe(body.firstElementChild);
    return () => observer.disconnect();
  }, []);

  const startSlide = (e: PointerEvent<HTMLDivElement>) => {
    const { current: thumb } = thumbRef;
    if (e.button !== 0 || press.current !== null || thumb === null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { top, height } = thumb.getBoundingClientRect();
    // off the thumb, its middle goes there
    press.current = { pointerId: e.pointerId, grab: e.target === thumb ? (e.clientY - top) / height : 0.5 };
    slide(e);
  };
  const slide = (e: PointerEvent<HTMLDivElement>) => {
    const [from, body] = [press.current, bodyRef.current];
    if (from?.pointerId !== e.pointerId || body === null) return;
    const { range, height, travel } = measure(body);
    const rect = e.currentTarget.getBoundingClientRect();
    const y = ((e.clientY - rect.top) / rect.height) * body.clientHeight; // the dock is zoomed
    body.scrollTop = ((y - from.grab * height) / travel) * range;
  };

  return (
    <div className="group/scroll relative flex min-h-0 flex-col">
      <div
        ref={bodyRef}
        className="min-h-0 touch-none overflow-y-auto overscroll-contain [scrollbar-width:none] group-data-scrolls/scroll:pr-4"
        onScroll={sync}
      >
        {children}
      </div>
      <div
        ref={sliderRef}
        data-slider
        className="group/slider absolute inset-y-0 right-0 hidden w-4 cursor-ns-resize touch-none bg-white/5 group-data-scrolls/scroll:block"
        onPointerDown={startSlide}
        onPointerMove={slide}
        onLostPointerCapture={(e) => {
          if (press.current?.pointerId === e.pointerId) press.current = null;
        }}
      >
        <div
          ref={thumbRef}
          className="absolute inset-x-1 rounded bg-white/40 group-hover/slider:bg-white/60 group-active/slider:bg-white/80"
        />
      </div>
    </div>
  );
}

/** How far the rows scroll, the thumb's height, and how far it travels */
function measure({ scrollHeight, clientHeight }: HTMLElement) {
  const height = Math.min(clientHeight, Math.max(minThumbPx, clientHeight ** 2 / scrollHeight));
  return { range: scrollHeight - clientHeight, height, travel: Math.max(1, clientHeight - height) };
}

const minThumbPx = 20;
