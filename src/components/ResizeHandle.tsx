import { useState } from 'react';

interface ResizeHandleProps {
  direction: 'horizontal' | 'vertical';
  onDragDelta: (delta: number) => void;
  ariaLabel: string;
}

export function ResizeHandle({ direction, onDragDelta, ariaLabel }: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(true);
    let lastPos = direction === 'horizontal' ? e.clientX : e.clientY;
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';

    const handleMove = (ev: PointerEvent) => {
      const current = direction === 'horizontal' ? ev.clientX : ev.clientY;
      const delta = current - lastPos;
      if (delta !== 0) {
        lastPos = current;
        onDragDelta(delta);
      }
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  if (direction === 'horizontal') {
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={ariaLabel}
        onPointerDown={handlePointerDown}
        className="hidden lg:flex relative w-1 shrink-0 cursor-col-resize items-center justify-center group select-none z-10 bg-slate-200 dark:bg-slate-800 hover:bg-blue-500 transition-colors"
      >
        <div className="absolute inset-y-0 -left-1 -right-1" />
        <div
          className={`w-0.5 h-8 rounded-full transition-colors ${
            dragging ? 'bg-blue-600' : 'bg-slate-400/70 group-hover:bg-white'
          }`}
        />
      </div>
    );
  }

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      className="hidden lg:flex relative h-1 w-full shrink-0 cursor-row-resize items-center justify-center group select-none z-10 bg-slate-200 dark:bg-slate-800 hover:bg-blue-500 transition-colors"
    >
      <div className="absolute inset-x-0 -top-1 -bottom-1" />
      <div
        className={`h-0.5 w-8 rounded-full transition-colors ${
          dragging ? 'bg-blue-600' : 'bg-slate-400/70 group-hover:bg-white'
        }`}
      />
    </div>
  );
}
