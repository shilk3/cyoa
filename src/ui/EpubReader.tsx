import { useEffect, useRef, useState } from 'react';
import ePub, { EpubCFI, type Book as EpubBook, type Rendition, type NavItem } from 'epubjs';
import type { Book, BookPart, Highlight } from '../book/types';
import { getBook, getPosition, putBook, putPosition } from '../storage/db';
import { HIGHLIGHTS_REFRESH } from '../tracker/sync';
import { highlightsFor, newHighlight, removeHighlight as removeStoredHighlight, saveHighlights } from '../tracker/highlights';
import { Modal } from './FolderDialogs';
import { dropWholeBookEntry, logOpened, logPartOpened, logProgress } from '../tracker/log';
import { PartsDialog } from './PartsDialog';
import { LibraryButton } from './LibraryButton';
import { Icon, ToolButton } from './icons';
import { DropPanel } from './DropPanel';
import { ThemePicker } from './ThemePicker';
import { onThemeChange } from './theme';
import { SwipeTracker } from './swipe';
import { MARGINS, SPACING, WIDTHS, useLayoutPrefs, type LayoutPrefs } from './layoutPrefs';
import { LayoutPicker } from './LayoutPicker';

type Flow = 'paginated' | 'scrolled-doc';

const PREFS_KEY = 'inkbook:epub-prefs';

interface Prefs {
  fontSize: number; // percent
  flow: Flow;
}

function loadPrefs(): Prefs {
  try {
    return { fontSize: 100, flow: 'paginated', ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return { fontSize: 100, flow: 'paginated' };
  }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // Preferences are a convenience; ignore storage failures.
  }
}

/**
 * Styles injected into the book's iframe: the app's theme colours (so dark mode applies inside
 * the book too) and the reader's line-spacing choice. In scroll layout the side margins are body
 * padding; in page layout epub.js manages body padding itself, so margins come from its `gap`.
 */
function themeRules(layout: LayoutPrefs, flow: Flow) {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const { lineHeight, paragraphGap } = SPACING[layout.spacing];
  const body: Record<string, string> = {
    color: `${v('--fg')} !important`,
    background: `${v('--bg')} !important`,
    'line-height': `${lineHeight} !important`,
  };
  if (flow === 'scrolled-doc') body.padding = `0 ${MARGINS[layout.margins]}px !important`;
  return {
    body,
    'p, li, blockquote, div': { 'line-height': `${lineHeight} !important` },
    p: { 'margin-top': '0 !important', 'margin-bottom': `${paragraphGap} !important` },
    // Some books set their own text and background colours (often black text), which made them
    // unreadable in dark mode. Every element takes the theme's text colour instead, on a clear
    // background.
    'body *': { color: 'inherit !important', 'background-color': 'transparent !important', 'border-color': `${v('--border')} !important` },
    'a, a:link, a:visited, a *': { color: `${v('--accent')} !important` },
  };
}

export function EpubReader({ book }: { book: Book }) {
  const host = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const epubRef = useRef<EpubBook | null>(null);
  const [toc, setToc] = useState<NavItem[]>([]);
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings' | 'notes'>('none');
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [layout] = useLayoutPrefs();
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [percent, setPercent] = useState<number | null>(null);
  const [chapter, setChapter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const chapterRef = useRef('');
  chapterRef.current = chapter;

  // Highlights and notes. While selecting, the page-turning layer steps aside so text can be
  // selected the same way in page and scroll layout.
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<{ cfi: string; text: string } | null>(null);
  const [editingNote, setEditingNote] = useState<Highlight | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void highlightsFor(book).then((list) => {
        if (cancelled) return;
        const r = renditionRef.current;
        // Redraw: some may have been removed or added on another device.
        if (r) highlightsRef.current.forEach((h) => r.annotations.remove(h.cfi, 'highlight'));
        setHighlights(list);
        if (r) list.forEach((h) => markHighlight(r, h));
      });
    load();
    window.addEventListener(HIGHLIGHTS_REFRESH, load);
    return () => {
      cancelled = true;
      window.removeEventListener(HIGHLIGHTS_REFRESH, load);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Safari doesn't report selection changes inside the book's frame, so look every so often.
  useEffect(() => {
    if (!selecting) return;
    const timer = setInterval(() => {
      for (const c of contentsOf(renditionRef.current)) {
        const sel = c.document.getSelection();
        const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().trim() : '';
        if (!text) continue;
        try {
          const cfi = c.cfiFromRange(sel!.getRangeAt(0));
          setPicked((p) => (p?.cfi === cfi ? p : { cfi, text }));
        } catch {
          /* a selection epub.js can't describe: ignore it */
        }
        return;
      }
    }, 300);
    return () => clearInterval(timer);
  }, [selecting]);

  const stopSelecting = () => {
    for (const c of contentsOf(renditionRef.current)) c.document.getSelection()?.removeAllRanges();
    setPicked(null);
    setSelecting(false);
    // Selecting can nudge the page sideways in page layout; settle back onto the page.
    const r = renditionRef.current;
    const at = (r?.currentLocation() as unknown as { start?: { cfi: string } } | undefined)?.start?.cfi;
    if (r && at && prefs.flow === 'paginated') void r.display(at);
  };

  const addHighlight = async (withNote: boolean) => {
    if (!picked) return;
    const [h] = await saveHighlights([newHighlight(book, { cfi: picked.cfi, text: picked.text, chapter: chapterRef.current })]);
    setHighlights((list) => [...list, h]);
    if (renditionRef.current) markHighlight(renditionRef.current, h);
    stopSelecting();
    if (withNote) setEditingNote(h);
  };

  const saveNote = async (h: Highlight, note: string) => {
    const [next] = await saveHighlights([{ ...h, note: note.trim() || undefined }]);
    setHighlights((list) => list.map((x) => (x.id === h.id ? next : x)));
    setEditingNote(null);
  };

  const removeHighlight = async (h: Highlight) => {
    await removeStoredHighlight(h);
    renditionRef.current?.annotations.remove(h.cfi, 'highlight');
    setHighlights((list) => list.filter((x) => x.id !== h.id));
    setEditingNote(null);
  };

  const sortedHighlights = [...highlights].sort((a, b) => {
    try {
      return new EpubCFI().compare(a.cfi, b.cfi);
    } catch {
      return a.created.localeCompare(b.created);
    }
  });

  const copyNotes = async () => {
    const text = [book.manifest.title, ...sortedHighlights.map((h) => [h.chapter && `[${h.chapter}]`, `“${h.text}”`, h.note && `Note: ${h.note}`].filter(Boolean).join('\n'))].join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      alert('Copied your highlights and notes.');
    } catch {
      alert("Couldn't copy on this device.");
    }
  };
  /** Omnibus e-books: the books inside it, for the reading log. */
  const [parts, setParts] = useState<BookPart[]>(book.parts ?? []);
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const [editingParts, setEditingParts] = useState(false);
  /** Spine position of the page showing, so a change to the parts can log the current one. */
  const spineIndex = useRef<number | null>(null);
  const loggedPart = useRef<string | null>(null);

  /** Logs the book being read when an omnibus moves into another of its books. */
  const trackPart = (index: number): number => {
    spineIndex.current = index;
    const epub = epubRef.current;
    const list = partsRef.current;
    if (!epub || !list.length) return -1;
    // Contents links can be written relative to a different folder than the book's page list,
    // so fall back to matching the end of the file path. Never let this get in the way of reading.
    const spineItems = ((epub.spine as unknown as { spineItems?: { href: string; index: number }[] }).spineItems ?? []);
    const startOf = (href: string) => {
      const file = decodeURIComponent(href.split('#')[0]);
      try {
        const hit = (epub.spine.get(file) as { index?: number } | null)?.index;
        if (hit !== undefined) return hit;
      } catch {
        /* fall through */
      }
      const found = spineItems.find((s) => {
        const h = decodeURIComponent(s.href);
        return h === file || h.endsWith('/' + file) || file.endsWith('/' + h);
      });
      return found ? found.index : Infinity;
    };
    const starts = list.map((p) => startOf(p.href));
    partSpineStarts.current = starts;
    let current = -1;
    starts.forEach((start, i) => {
      if (start <= index && (current < 0 || start >= starts[current])) current = i;
    });
    if (current < 0 || loggedPart.current === list[current].href) return current;
    loggedPart.current = list[current].href;
    void logPartOpened(book, list[current], list[current - 1]);
    return current;
  };

  /** Spine positions where each book of an omnibus starts, and the same as shares of the whole. */
  const partSpineStarts = useRef<number[]>([]);
  const partShares = useRef<{ key: string; shares: number[] } | null>(null);

  /** Reading log: how far through the book (or the current book of an omnibus) this page is. */
  const reportProgress = (percent: number | null, part: number) => {
    const epub = epubRef.current;
    if (percent === null || !epub) return;
    const list = partsRef.current;
    if (!list.length) return void logProgress(book.id, percent * 100);
    if (part < 0) return;
    const total = epub.locations.length();
    if (!total) return;
    const key = `${total}:${partSpineStarts.current.join(',')}`;
    if (partShares.current?.key !== key) {
      // Where each book starts, as a share of the whole: the first page location in its part.
      const spineOf: number[] = [];
      for (let i = 0; i < total; i++) {
        try {
          spineOf.push(new EpubCFI(epub.locations.cfiFromLocation(i) as unknown as string).spinePos);
        } catch {
          spineOf.push(-1);
        }
      }
      const shares = partSpineStarts.current.map((start) => {
        const i = spineOf.findIndex((sp) => sp >= start);
        return i < 0 ? 1 : i / total;
      });
      partShares.current = { key, shares };
    }
    const shares = partShares.current.shares;
    const from = shares[part];
    const to = shares.slice(part + 1).find((x) => x > from) ?? 1;
    if (to <= from) return;
    void logProgress(book.id, ((percent - from) / (to - from)) * 100, list[part].href);
  };

  const saveParts = async (next: BookPart[]) => {
    setEditingParts(false);
    const fresh = (await getBook(book.id)) ?? book;
    await putBook({ ...fresh, parts: next.length ? next : undefined });
    setParts(next);
    partsRef.current = next;
    loggedPart.current = null;
    if (next.length) {
      await dropWholeBookEntry(book.id);
      if (spineIndex.current !== null) trackPart(spineIndex.current);
    } else {
      await logOpened(book);
    }
  };

  // (Re)create the rendition when the book or the layout mode changes.
  useEffect(() => {
    if (!book.epub || !host.current) return;
    let cancelled = false;
    const el = host.current;
    let epub: EpubBook | null = null;
    let rendition: Rendition | null = null;

    (async () => {
      try {
        epub = ePub(await book.epub!.arrayBuffer());
        epubRef.current = epub;
        // `gap` is a real epub.js option that its type definitions leave out.
        rendition = epub.renderTo(el, {
          width: '100%',
          height: '100%',
          flow: prefs.flow,
          // Two pages side by side when the column is wide enough (big screens, page layout).
          spread: layout.width === 'standard' ? 'none' : 'auto',
          // Space between pages; half of it shows at each side of the text.
          gap: MARGINS[layout.margins] * 2,
          allowScriptedContent: false,
        } as Parameters<EpubBook['renderTo']>[1]);
        renditionRef.current = rendition;
        rendition.themes.register('app', themeRules(layoutRef.current, prefs.flow));
        rendition.themes.select('app');
        rendition.themes.fontSize(`${prefs.fontSize}%`);

        const nav = await epub.loaded.navigation;
        if (cancelled) return;
        setToc(nav.toc);
        const labelFor = (href: string) => {
          const file = href.split('#')[0];
          const flat = (items: NavItem[]): NavItem[] => items.flatMap((i) => [i, ...flat(i.subitems ?? [])]);
          return flat(nav.toc).find((i) => i.href.split('#')[0].endsWith(file) || file.endsWith(i.href.split('#')[0]))?.label.trim() ?? '';
        };

        const saved = await getPosition(book.id);
        if (cancelled) return;
        // Until page counts are ready, keep showing (and saving) the last known percentage.
        let lastPercent = saved?.percent ?? null;
        let lastCfi = saved?.cfi ?? '';
        let lastPart = -1;
        const savePosition = () => {
          if (lastCfi) void putPosition({ bookId: book.id, cfi: lastCfi, percent: lastPercent, updated: new Date().toISOString() });
        };

        rendition.on('relocated', (loc: { start: { cfi: string; href: string; index: number }; atStart: boolean; atEnd: boolean }) => {
          setChapter(labelFor(loc.start.href));
          let part = -1;
          try {
            part = trackPart(loc.start.index);
          } catch {
            // The reading log must never stop the page turning.
          }
          lastCfi = loc.start.cfi;
          const located = epub!.locations.length() > 0;
          if (located) lastPercent = epub!.locations.percentageFromCfi(loc.start.cfi);
          setPercent(lastPercent);
          savePosition();
          lastPart = part;
          if (located) {
            try {
              reportProgress(lastPercent, part);
            } catch {
              /* as above */
            }
          }
        });

        // Taps and swipes are caught by a layer over the page (see TouchLayer below): Safari
        // doesn't pass touches inside the book's frame on to the app, because the frame runs
        // with the book's scripts switched off.
        rendition.on('keyup', (e: KeyboardEvent) => onKey(e));

        await rendition.display(saved?.cfi || undefined);
        highlightsRef.current.forEach((h) => markHighlight(rendition!, h));

        // Page counts need a pass over the whole book; do it after the first page shows.
        await epub.locations.generate(1600);
        if (cancelled) return;
        if (lastCfi) {
          lastPercent = epub.locations.percentageFromCfi(lastCfi);
          setPercent(lastPercent);
          savePosition();
          try {
            reportProgress(lastPercent, lastPart);
          } catch {
            /* the reading log must never get in the way of reading */
          }
        }
      } catch (e) {
        if (!cancelled) setError(`Couldn't open this e-book: ${(e as Error).message}`);
      }
    })();

    return () => {
      cancelled = true;
      rendition?.destroy();
      epub?.destroy();
      renditionRef.current = null;
      epubRef.current = null;
    };
    // Font size, colours and spacing are applied live below; layout and margin changes need a
    // fresh rendition (epub.js only reads its page gap when it starts).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.epub, prefs.flow, layout.margins, layout.width]);

  useEffect(() => {
    renditionRef.current?.themes.fontSize(`${prefs.fontSize}%`);
    savePrefs(prefs);
  }, [prefs]);

  // Restyle the book when the theme (picker or system setting) or line spacing changes.
  const restyle = () => {
    const r = renditionRef.current;
    if (!r) return;
    r.themes.register('app', themeRules(layoutRef.current, prefs.flow));
    r.themes.select('app');
  };
  useEffect(() => onThemeChange(restyle));
  useEffect(restyle, [layout.spacing]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') void renditionRef.current?.prev();
    if (e.key === 'ArrowRight' || e.key === 'PageDown') void renditionRef.current?.next();
  };
  useEffect(() => {
    window.addEventListener('keyup', onKey);
    return () => window.removeEventListener('keyup', onKey);
  }, []);

  const goTo = (href: string) => {
    void renditionRef.current?.display(href);
    setPanel('none');
  };

  return (
    <div className="epub-reader">
      <div className="top-bar">
        <header className="toolbar">
          <LibraryButton />
          <h1 className="toolbar-title">{book.manifest.title}</h1>
          <div className="toolbar-actions">
            <ToolButton icon="highlight" label="Highlight" active={selecting || panel === 'notes'} onClick={() => (selecting ? stopSelecting() : (setPanel('none'), setSelecting(true)))} />
            <ToolButton icon="contents" label="Contents" active={panel === 'toc'} onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')} />
            <ToolButton icon="display" label="Display" active={panel === 'settings'} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')} />
          </div>
        </header>

        {panel === 'toc' && (
          <DropPanel onClose={() => setPanel('none')}>
            {toc.length > 0 && (
              // Not part of the contents: a setting for the reading log, so it looks like one.
              <button
                className="toc-parts"
                onClick={() => {
                  setPanel('none');
                  setEditingParts(true);
                }}
              >
                <Icon name="log" />
                <span>
                  <strong>{parts.length ? `Tracked as ${parts.length} books` : 'Several books in this e-book?'}</strong>
                  <small className="muted">{parts.length ? 'Change how the reading log splits this e-book' : 'Track each one separately in your reading log'}</small>
                </span>
              </button>
            )}
            {toc.length === 0 ? <p className="muted">This book has no table of contents.</p> : <TocList items={toc} onGo={goTo} />}
          </DropPanel>
        )}
        {panel === 'settings' && (
          <DropPanel onClose={() => setPanel('none')}>
            <ThemePicker />
            <LayoutPicker />
            <div className="setting-row">
              <span>Text size</span>
              <button className="btn" onClick={() => setPrefs({ ...prefs, fontSize: Math.max(70, prefs.fontSize - 10) })} aria-label="Smaller text">A−</button>
              <span className="muted small">{prefs.fontSize}%</span>
              <button className="btn" onClick={() => setPrefs({ ...prefs, fontSize: Math.min(200, prefs.fontSize + 10) })} aria-label="Larger text">A+</button>
            </div>
            <div className="setting-row">
              <span>Layout</span>
              <button className={`btn ${prefs.flow === 'paginated' ? 'active' : ''}`} onClick={() => setPrefs({ ...prefs, flow: 'paginated' })}>Pages</button>
              <button className={`btn ${prefs.flow === 'scrolled-doc' ? 'active' : ''}`} onClick={() => setPrefs({ ...prefs, flow: 'scrolled-doc' })}>Scroll</button>
            </div>
          </DropPanel>
        )}
        {panel === 'notes' && (
          <DropPanel onClose={() => setPanel('none')}>
            <div className="row">
              <button
                className="btn primary"
                onClick={() => {
                  setPanel('none');
                  setSelecting(true);
                }}
              >
                <Icon name="highlight" /> Highlight text
              </button>
              {highlights.length > 0 && <button className="btn" onClick={() => void copyNotes()}>Copy all</button>}
            </div>
            {sortedHighlights.length === 0 ? (
              <p className="muted">No highlights yet. Tap “Highlight text”, then press and hold on the words you want.</p>
            ) : (
              <ul className="hl-list">
                {sortedHighlights.map((h) => (
                  <li key={h.id}>
                    <button
                      className="hl-item"
                      onClick={() => {
                        void renditionRef.current?.display(h.cfi);
                        setPanel('none');
                      }}
                    >
                      {h.chapter && <span className="muted small">{h.chapter}</span>}
                      <span className="hl-quote">“{h.text}”</span>
                      {h.note && <span className="hl-note">{h.note}</span>}
                    </button>
                    <button className="btn small" onClick={() => setEditingNote(h)} aria-label={`${h.note ? 'Edit note' : 'Add note'} for “${h.text.slice(0, 40)}”`}>
                      {h.note ? 'Edit note' : 'Add note'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </DropPanel>
        )}
      </div>

      {error ? (
        <div className="empty-state"><p className="error-box">{error}</p></div>
      ) : (
        <div className={`ebook-stage flow-${prefs.flow}`} style={{ ['--page-margin' as string]: `${MARGINS[layout.margins]}px`, ['--page-width' as string]: WIDTHS[layout.width] }}>
          <div className="ebook-host" ref={host} />
          {prefs.flow === 'paginated' && !selecting && <TouchLayer host={host} rendition={renditionRef} epub={epubRef} />}
        </div>
      )}

      {/* Turn pages by swiping or tapping the left or right edge, like other e-readers. */}
      {editingParts && <PartsDialog toc={toc} parts={parts} onSave={(p) => void saveParts(p)} onClose={() => setEditingParts(false)} />}

      {selecting && (
        <div className="hl-bar" role="toolbar" aria-label="Highlight">
          <p className="hl-hint small">{picked ? `“${picked.text.length > 90 ? picked.text.slice(0, 90) + '…' : picked.text}”` : 'Press and hold on the text, then drag to select it.'}</p>
          <div className="hl-actions">
            <button className="btn primary" disabled={!picked} onClick={() => void addHighlight(false)}>Highlight</button>
            <button className="btn" disabled={!picked} onClick={() => void addHighlight(true)}>Add note</button>
            <button
              className="btn"
              onClick={() => {
                stopSelecting();
                setPanel('notes');
              }}
            >
              All{highlights.length ? ` (${highlights.length})` : ''}
            </button>
            <button className="btn ghost" onClick={stopSelecting}>Done</button>
          </div>
        </div>
      )}

      {editingNote && <NoteDialog highlight={editingNote} onSave={(n) => void saveNote(editingNote, n)} onDelete={() => void removeHighlight(editingNote)} onClose={() => setEditingNote(null)} />}

      <footer className="epub-footer">
        <span className="epub-where muted small">
          {chapter && <span className="epub-chapter">{chapter}</span>}
          {percent !== null && <span>{Math.round(percent * 100)}%</span>}
        </span>
      </footer>
    </div>
  );
}

interface EpubContents {
  document: Document;
  sectionIndex: number;
  cfiFromRange(range: Range): string;
}

function contentsOf(r: Rendition | null): EpubContents[] {
  return (r?.getContents() as unknown as EpubContents[] | undefined) ?? [];
}

/** Draws a highlight on the book (epub.js keeps it in place as pages are laid out again). */
function markHighlight(r: Rendition, h: Highlight) {
  try {
    r.annotations.remove(h.cfi, 'highlight');
    r.annotations.highlight(h.cfi, { id: h.id }, undefined, 'pf-highlight', { fill: '#f2c94c', 'fill-opacity': '0.4', 'mix-blend-mode': 'normal' });
  } catch {
    /* a highlight that no longer fits the book: leave it in the list only */
  }
}

function NoteDialog({ highlight, onSave, onDelete, onClose }: { highlight: Highlight; onSave: (note: string) => void; onDelete: () => void; onClose: () => void }) {
  const [note, setNote] = useState(highlight.note ?? '');
  return (
    <Modal title="Note" onClose={onClose}>
      <blockquote className="hl-quote-block">“{highlight.text}”</blockquote>
      <label className="field">
        <span>Your note</span>
        <textarea rows={5} value={note} autoFocus onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row">
        <button className="btn primary" onClick={() => onSave(note)}>Save</button>
        <button
          className="btn"
          onClick={() => {
            if (confirm('Remove this highlight and its note?')) onDelete();
          }}
        >
          Remove highlight
        </button>
      </div>
    </Modal>
  );
}

/**
 * Turns pages in page layout: tap the left or right third, or swipe sideways. It lies over the
 * book, so taps on links are passed on to them by hand: the layer finds what's under the finger.
 */
function TouchLayer({ host, rendition, epub }: { host: React.RefObject<HTMLDivElement | null>; rendition: React.RefObject<Rendition | null>; epub: React.RefObject<EpubBook | null> }) {
  const swipe = useRef(new SwipeTracker());
  const swipedAt = useRef(0);

  /** The link under a point on screen, if any, with the book page it's on. */
  const linkAt = (x: number, y: number) => {
    for (const frame of host.current?.querySelectorAll('iframe') ?? []) {
      const r = frame.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const doc = frame.contentDocument;
      const a = doc?.elementFromPoint(x - r.left, y - r.top)?.closest('a[href]');
      if (doc && a) return { a, doc };
    }
    return null;
  };

  const followLink = (a: Element, doc: Document) => {
    const href = a.getAttribute('href') ?? '';
    if (/^(https?|mailto):/i.test(href)) {
      window.open(href, '_blank', 'noopener');
      return;
    }
    const r = rendition.current;
    const contents = (r?.getContents() as unknown as { document: Document; sectionIndex: number }[] | undefined)?.find((c) => c.document === doc);
    const section = contents && (epub.current?.spine.get(contents.sectionIndex) as { href?: string } | undefined);
    if (!r || !section?.href) return;
    const target = new URL(href, `https://book.invalid/${section.href}`);
    void r.display(decodeURIComponent(target.pathname.slice(1)) + target.hash);
  };

  return (
    <div
      className="ebook-touch"
      onTouchStart={(e) => {
        if (e.touches.length > 1) return swipe.current.cancel();
        swipe.current.start(e.touches[0].clientX, e.touches[0].clientY);
      }}
      onTouchMove={(e) => {
        swipe.current.move(e.touches[0].clientX, e.touches[0].clientY);
      }}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        const turn = swipe.current.end(t.clientX, t.clientY);
        if (!turn) return;
        swipedAt.current = Date.now();
        void (turn > 0 ? rendition.current?.next() : rendition.current?.prev());
      }}
      onTouchCancel={() => swipe.current.cancel()}
      onClick={(e) => {
        if (Date.now() - swipedAt.current < 500) return; // the end of a swipe, not a tap
        const link = linkAt(e.clientX, e.clientY);
        if (link) return followLink(link.a, link.doc);
        const r = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        if (x < 1 / 3) void rendition.current?.prev();
        else if (x > 2 / 3) void rendition.current?.next();
      }}
    />
  );
}

function TocList({ items, onGo }: { items: NavItem[]; onGo: (href: string) => void }) {
  return (
    <ul className="toc">
      {items.map((i) => (
        <li key={i.id || i.href}>
          <button className="link" onClick={() => onGo(i.href)}>{i.label.trim()}</button>
          {i.subitems && i.subitems.length > 0 && <TocList items={i.subitems} onGo={onGo} />}
        </li>
      ))}
    </ul>
  );
}
