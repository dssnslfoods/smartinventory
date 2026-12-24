import { useEffect, useRef, useState } from 'react';

/** A4 at 96 dpi. */
export const PAGE_W = 794;

/**
 * A full-screen print preview over the page: takes the focus and gives it
 * back, closes on Escape, names the PDF, and scales the A4 pages to the width
 * of the screen.
 */
export function usePrintOverlay(fileName: string, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const title = document.title;
    const overflow = document.body.style.overflow;
    document.title = fileName;   // the PDF's suggested name
    document.body.style.overflow = 'hidden';
    box.current?.focus();
    const fit = () => { if (box.current) setScale(box.current.clientWidth / PAGE_W); };
    fit();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('resize', fit);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('keydown', key);
      document.title = title;
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, [fileName]);
  return { box, scale };
}
