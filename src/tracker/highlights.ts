/**
 * E-book highlights and notes. They live on this device and, when OneDrive sync is on, in
 * `highlights.json` (plus a readable `highlights.md`) next to the reading log. Book ids differ
 * from device to device, so each highlight also carries a key made from the book's title and
 * author, which is how a synced highlight finds its book on another device.
 */
import { listAllHighlights, putHighlights } from '../storage/db';
import type { Book, Highlight } from '../book/types';

const EVENT = 'pagefork:highlightschange'; // changed here (needs syncing)

export function onLocalHighlightChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** The same book on any device: its title and author, tidied. */
export function bookKey(book: Pick<Book, 'manifest'>): string {
  const tidy = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  return `${tidy(book.manifest.title)}|${tidy(book.manifest.author ?? '')}`;
}

/** A book's highlights, including ones made on other devices. */
export async function highlightsFor(book: Book): Promise<Highlight[]> {
  const key = bookKey(book);
  return (await listAllHighlights()).filter((h) => !h.deleted && (h.bookId === book.id || h.bookKey === key));
}

/** Saves highlights (stamping them as changed now), which also triggers a sync. */
export async function saveHighlights(list: Highlight[]): Promise<Highlight[]> {
  const now = new Date().toISOString();
  const stamped = list.map((h) => ({ ...h, updated: now }));
  await putHighlights(stamped);
  window.dispatchEvent(new Event(EVENT));
  return stamped;
}

export function newHighlight(book: Book, fields: { cfi: string; text: string; chapter?: string }): Highlight {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    bookId: book.id,
    bookKey: bookKey(book),
    bookTitle: book.manifest.title,
    bookAuthor: book.manifest.author || undefined,
    cfi: fields.cfi,
    text: fields.text.slice(0, 4000),
    chapter: fields.chapter || undefined,
    created: now,
    updated: now,
  };
}

/** Deletes a highlight, keeping a marker so the deletion reaches other devices too. */
export async function removeHighlight(h: Highlight): Promise<void> {
  await saveHighlights([{ id: h.id, bookId: h.bookId, cfi: '', text: '', created: h.created, updated: h.updated, deleted: true }]);
}

/** Combines two copies: for each highlight, the most recently changed copy wins. */
export function mergeHighlights(a: Highlight[], b: Highlight[]): Highlight[] {
  const out = new Map<string, Highlight>();
  for (const h of [...a, ...b]) {
    const cur = out.get(h.id);
    if (!cur || h.updated > cur.updated) out.set(h.id, h);
  }
  return [...out.values()];
}

/** Checks a highlight read from a file, dropping anything that isn't the right shape. */
export function cleanHighlight(raw: unknown): Highlight | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (k: string, max = 500) => (typeof r[k] === 'string' ? (r[k] as string).slice(0, max) : undefined);
  if (typeof r.id !== 'string' || typeof r.updated !== 'string' || typeof r.cfi !== 'string') return null;
  return {
    id: r.id.slice(0, 100),
    bookId: str('bookId', 100) ?? '',
    bookKey: str('bookKey', 1000),
    bookTitle: str('bookTitle'),
    bookAuthor: str('bookAuthor'),
    cfi: r.cfi.slice(0, 2000),
    text: str('text', 4000) ?? '',
    note: str('note', 20_000),
    chapter: str('chapter'),
    created: str('created', 40) ?? (r.updated as string),
    updated: (r.updated as string).slice(0, 40),
    deleted: r.deleted === true ? true : undefined,
  };
}

export function parseHighlights(text: string | null): Highlight[] {
  if (!text) return [];
  try {
    const json = JSON.parse(text);
    const list: unknown[] = Array.isArray(json?.highlights) ? json.highlights : [];
    return list.map(cleanHighlight).filter((h): h is Highlight => !!h);
  } catch {
    return [];
  }
}

/** A readable copy for OneDrive: books in title order, highlights in the order they were made. */
export function toMarkdown(list: Highlight[]): string {
  const live = list.filter((h) => !h.deleted);
  const books = new Map<string, Highlight[]>();
  for (const h of live) {
    const k = h.bookKey ?? h.bookId;
    books.set(k, [...(books.get(k) ?? []), h]);
  }
  const out = ['# Pagefork highlights and notes', ''];
  const sorted = [...books.values()].sort((x, y) => (x[0].bookTitle ?? '').localeCompare(y[0].bookTitle ?? ''));
  for (const hs of sorted) {
    out.push(`## ${hs[0].bookTitle ?? 'Untitled'}${hs[0].bookAuthor ? ` — ${hs[0].bookAuthor}` : ''}`, '');
    for (const h of hs.sort((a, b) => a.created.localeCompare(b.created))) {
      out.push(`> ${h.text.replace(/\n+/g, ' ')}`);
      if (h.chapter) out.push(`> — *${h.chapter}*`);
      if (h.note) out.push('', h.note);
      out.push('');
    }
  }
  return out.join('\n');
}
