import type { PointerEvent } from 'react';

interface Props {
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
  onDone?: (width: number) => void;
}

/** The right edge of its parent, which the mouse can drag. */
export function Resizer({ width, min, max, onResize, onDone }: Props) {
  const handleDown = (down: PointerEvent<HTMLDivElement>) => {
    down.preventDefault();
    down.stopPropagation();
    const handle = down.currentTarget;
    let next = width;
    const handleMove = (move: globalThis.PointerEvent) => {
      next = Math.min(max, Math.max(min, width + move.clientX - down.clientX));
      onResize(next);
    };
    handle.setPointerCapture(down.pointerId);
    handle.addEventListener('pointermove', handleMove);
    handle.addEventListener(
      'lostpointercapture',
      () => {
        handle.removeEventListener('pointermove', handleMove);
        onDone?.(next);
      },
      { once: true },
    );
  };
  return <div className="resizer" onPointerDown={handleDown} />;
}
