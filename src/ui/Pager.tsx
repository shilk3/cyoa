import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SwipeTracker } from './swipe';

/**
 * Lays its content out as pages (CSS columns), turned by swiping sideways, tapping the left or
 * right edge (like other e-readers), or the arrow keys. Two pages side by side on wide screens.
 * Whenever `anchorKey` changes (a choice was made), it turns to the page where the newest
 * chosen line (`.picked`) is, so the story carries on from there.
 */
export function Pager({ children, anchorKey }: { children: ReactNode; anchorKey: number }) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const swipe = useRef(new SwipeTracker());

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cols = size.w >= 900 ? 2 : 1;
  const gap = cols === 2 ? 56 : 32;
  const colWidth = Math.max(1, (size.w - gap * (cols - 1)) / cols);
  const step = size.w + gap; // one screenful: `cols` columns plus the gap after them

  /** The choice count last turned to, and the page count then, to tell new text from a resize. */
  const anchored = useRef<{ key: number; total: number } | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;

  // Count pages whenever the text or the page size changes. New text (a choice was made) turns to
  // the newest choice. A resize only keeps your place: on iPhone the screen height changes every
  // time Safari's toolbar shows or hides, and jumping back then undid page turns.
  useLayoutEffect(() => {
    const el = content.current;
    if (!el || !size.w) return;
    const total = Math.max(1, Math.ceil((el.scrollWidth + gap) / step));
    setPages(total);
    const prev = anchored.current;
    anchored.current = { key: anchorKey, total };
    if (prev && prev.key === anchorKey) {
      const p = pageRef.current;
      setPage(Math.min(total - 1, prev.total === total ? p : Math.floor((p / prev.total) * total)));
      return;
    }
    const picked = el.querySelectorAll('.picked');
    const last = picked[picked.length - 1] as HTMLElement | undefined;
    if (last) {
      const x = last.getBoundingClientRect().left - el.getBoundingClientRect().left;
      setPage(Math.min(total - 1, Math.max(0, Math.floor((x + 1) / step))));
    } else {
      setPage(0);
    }
  }, [anchorKey, size.w, size.h, step, gap]);

  const go = useCallback((delta: number) => setPage((p) => Math.min(pages - 1, Math.max(0, p + delta))), [pages]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(1);
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  return (
    <div className="pager">
      <div
        className="pager-viewport"
        ref={viewport}
        onTouchStart={(e) => {
          if (e.touches.length > 1) return swipe.current.cancel(); // pinching
          swipe.current.start(e.touches[0].clientX, e.touches[0].clientY);
        }}
        onTouchMove={(e) => {
          swipe.current.move(e.touches[0].clientX, e.touches[0].clientY);
        }}
        onTouchEnd={(e) => {
          const t = e.changedTouches[0];
          const turn = swipe.current.end(t.clientX, t.clientY);
          if (turn) go(turn);
        }}
        onTouchCancel={() => swipe.current.cancel()}
        onClick={(e) => {
          // Tap the left or right third of the page to turn it (not when tapping a choice or a link).
          if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
          const r = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          if (x < 1 / 3) go(-1);
          else if (x > 2 / 3) go(1);
        }}
      >
        <div
          className="pager-content"
          ref={content}
          style={{
            width: `${size.w}px`,
            height: `${size.h}px`,
            columnWidth: `${colWidth}px`,
            columnGap: `${gap}px`,
            transform: `translateX(${-page * step}px)`,
            ['--pager-h' as string]: `${size.h}px`,
          }}
        >
          {children}
        </div>
      </div>
      <footer className="pager-footer">
        <span className="muted small" aria-live="polite">
          Page {page + 1} of {pages}
        </span>
      </footer>
    </div>
  );
}
