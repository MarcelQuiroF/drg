import { useEffect, useRef } from "react";
import { Icon } from "./Icon";

export function ModalFrame({ children, onClose, className = "", analyticsSection }: { children: React.ReactNode; onClose: () => void; className?: string; analyticsSection?: string }) {
  const pointerStart = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  // Solo al abrir. onClose cambia en cada dibujo de la página y, ahí, el foco se le quitaría a quien escribe.
  useEffect(() => sheet.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", close);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", close); document.body.style.overflow = previous; };
  }, [onClose]);
  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    pointerStart.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStart.current;
    pointerStart.current = null;
    if (!start || start.pointerId !== event.pointerId) return;
    const deltaY = event.clientY - start.y;
    const deltaX = Math.abs(event.clientX - start.x);
    if (deltaY >= 100 && deltaY > deltaX * 1.2) onClose();
  };
  return <div className="modalBackdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={sheet} tabIndex={-1} className={`sheet ${className}`} role="dialog" aria-modal="true" data-analytics-section={analyticsSection}><div className="sheetHandle" onPointerDown={startDrag} onPointerUp={finishDrag} onPointerCancel={() => { pointerStart.current = null; }} aria-label="Arrastra hacia abajo para cerrar" /><button className="closeButton" onClick={onClose} aria-label="Cerrar"><Icon name="close" /></button>{children}</div>
  </div>;
}
