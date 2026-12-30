/**
 * The private reading log: what's been read, when, and what you thought of it. It lives on this
 * device (IndexedDB) and, when connected, syncs to a file in your OneDrive (see onedrive.ts).
 * Books opened in Pagefork are logged automatically; anything else can be added by hand.
 */
import { listLog, putLogEntries } from '../storage/db';
import type { Book, BookPart, LogEntry, ReadStatus } from '../book/types';

const EVENT = 'pagefork:logchange'; // you changed the log (so it needs syncing)
const REFRESH = 'pagefork:logrefresh'; // the log changed some other way (a sync brought changes in)

export const STATUS_LABEL: Record<ReadStatus, string> = {
  reading: 'Reading',
  read: 'Read',
  want: 'Want to read',
  dnf: "Didn't finish",
};

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Any change to the log, for screens that show it. */
export function onLogChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  window.addEventListener(REFRESH, cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener(REFRESH, cb);
  };
}

/** Only changes made on this device (what needs sending to OneDrive). */
export function onLocalLogChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** Stores entries that came from elsewhere, as they are, without marking them as changed here. */
export async function storeSynced(entries: LogEntry[]): Promise<void> {
  await putLogEntries(entries);
  window.dispatchEvent(new Event(REFRESH));
}

/** Saves entries (stamping them as changed now) and lets the app know, which also triggers a sync. */
export async function saveEntries(entries: LogEntry[], { touch = true } = {}): Promise<void> {
  const now = new Date().toISOString();
  await putLogEntries(touch ? entries.map((e) => ({ ...e, updated: now })) : entries);
  window.dispatchEvent(new Event(EVENT));
}

/** Live entries (not deleted). */
export async function liveEntries(): Promise<LogEntry[]> {
  return (await listLog()).filter((e) => !e.deleted);
}

/** The entry for a book, or for one of the books inside an omnibus e-book (`part`). */
export async function entryForBook(bookId: string, part?: string): Promise<LogEntry | undefined> {
  return (await liveEntries()).find((e) => e.bookId === bookId && (e.part ?? undefined) === part);
}

export function newEntry(partial: Partial<LogEntry> & { title: string }): LogEntry {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), status: 'want', created: now, updated: now, ...partial };
}

/** A book was opened: log it as being read (started today) unless it's already logged as read. */
export async function logOpened(book: Book): Promise<void> {
  const existing = await entryForBook(book.id);
  if (existing) {
    if (existing.status === 'want') await saveEntries([{ ...existing, status: 'reading', started: existing.started ?? today() }]);
    return;
  }
  await saveEntries([
    newEntry({
      title: book.manifest.title,
      author: book.manifest.author || undefined,
      status: 'reading',
      started: today(),
      bookId: book.id,
    }),
  ]);
}

/** A choose-your-own-adventure book reached an ending for the first time: count it as read. */
export async function logFinished(book: Book): Promise<void> {
  const existing = await entryForBook(book.id);
  if (existing?.status === 'read') return;
  const base = existing ?? newEntry({ title: book.manifest.title, author: book.manifest.author || undefined, bookId: book.id, started: today() });
  await saveEntries([{ ...base, status: 'read', finished: base.finished ?? today() }]);
}

/**
 * How far through a book (or one book of an omnibus) you are, 0–100. Saved to its log entry when
 * the whole-number percentage changes, so it syncs and can be sorted on.
 */
export async function logProgress(bookId: string, percent: number, part?: string): Promise<void> {
  if (!Number.isFinite(percent)) return;
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  const e = await entryForBook(bookId, part);
  if (!e || e.progress === value) return;
  await saveEntries([{ ...e, progress: value }]);
}

/**
 * Fills in progress for logged books read before progress was kept, from what this device knows
 * (e-book positions, story sections seen). Never lowers a value set elsewhere.
 */
export async function fillProgress(): Promise<void> {
  const { getBook, getPosition, getProgress } = await import('../storage/db');
  const changes: LogEntry[] = [];
  for (const e of await liveEntries()) {
    if (!e.bookId || e.part || e.progress !== undefined) continue;
    const book = await getBook(e.bookId);
    if (!book) continue;
    let pct: number | undefined;
    if (book.kind === 'epub') {
      const pos = await getPosition(book.id);
      if (pos?.percent != null) pct = pos.percent * 100;
    } else {
      const p = await getProgress(book.id);
      if (p.total) pct = ((p.seen?.length ?? 0) / p.total) * 100;
    }
    if (pct !== undefined) changes.push({ ...e, progress: Math.max(0, Math.min(100, Math.round(pct))) });
  }
  if (changes.length) await saveEntries(changes);
}

/** How complete an entry is, for sorting: read counts as 100, nothing known as 0. */
export function completeness(e: LogEntry): number {
  if (e.status === 'read') return 100;
  return e.progress ?? 0;
}

/**
 * Reading one of the books inside an omnibus e-book: log it as being read. Reaching it from the
 * book just before it counts as having finished that one.
 */
export async function logPartOpened(book: Book, part: BookPart, previous?: BookPart): Promise<void> {
  const changes: LogEntry[] = [];
  const existing = await entryForBook(book.id, part.href);
  if (!existing) {
    changes.push(
      newEntry({
        title: part.title,
        author: book.manifest.author || undefined,
        collection: book.manifest.title,
        status: 'reading',
        started: today(),
        bookId: book.id,
        part: part.href,
      }),
    );
  } else if (existing.status === 'want') {
    changes.push({ ...existing, status: 'reading', started: existing.started ?? today() });
  }
  if (previous) {
    const prev = await entryForBook(book.id, previous.href);
    if (prev?.status === 'reading') changes.push({ ...prev, status: 'read', finished: prev.finished ?? today() });
  }
  if (changes.length) await saveEntries(changes);
}

/**
 * An e-book was set up as several books. Its single "reading" entry, if it has nothing of yours in
 * it (no rating, notes or tags), is replaced by the separate ones.
 */
export async function dropWholeBookEntry(bookId: string): Promise<void> {
  const e = await entryForBook(bookId);
  if (e && e.status === 'reading' && !e.rating && !e.notes && !e.tags?.length) await deleteEntry(e);
}

export async function deleteEntry(e: LogEntry): Promise<void> {
  // Keep only what's needed to sync the deletion.
  await saveEntries([{ id: e.id, title: '', status: e.status, created: e.created, updated: e.updated, deleted: true }]);
}

/** Combines two copies of the log: for each entry, the most recently changed copy wins. */
export function mergeLogs(a: LogEntry[], b: LogEntry[]): LogEntry[] {
  const out = new Map<string, LogEntry>();
  for (const e of [...a, ...b]) {
    const cur = out.get(e.id);
    if (!cur || e.updated > cur.updated) out.set(e.id, e);
  }
  return [...out.values()];
}

const CSV_COLUMNS = ['Title', 'Author', 'Source', 'Status', 'Started', 'Finished', 'Rating', 'Tags', 'Notes', 'Collection', 'Progress %'] as const;

function csvCell(v: string | number | undefined): string {
  const s = v === undefined ? '' : String(v);
  // Quote everything that needs it, and stop spreadsheet apps treating text as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A spreadsheet-friendly copy of the log (opens in Excel). */
export function toCsv(entries: LogEntry[]): string {
  const rows = entries
    .filter((e) => !e.deleted)
    .sort((x, y) => (y.finished ?? y.started ?? y.created).localeCompare(x.finished ?? x.started ?? x.created))
    .map((e) => [e.title, e.author, e.source, STATUS_LABEL[e.status], e.started, e.finished, e.rating, e.tags?.join('; '), e.notes, e.collection, e.progress].map(csvCell).join(','));
  return '\ufeff' + [CSV_COLUMNS.join(','), ...rows].join('\r\n') + '\r\n';
}

/** Checks an entry read from a file, dropping anything that isn't the right shape. */
export function cleanEntry(raw: unknown): LogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (k: string, max = 500) => (typeof r[k] === 'string' ? (r[k] as string).slice(0, max) : undefined);
  const statuses: ReadStatus[] = ['want', 'reading', 'read', 'dnf'];
  if (typeof r.id !== 'string' || typeof r.updated !== 'string') return null;
  const status = statuses.includes(r.status as ReadStatus) ? (r.status as ReadStatus) : 'read';
  const rating = typeof r.rating === 'number' && r.rating >= 1 && r.rating <= 5 ? Math.round(r.rating) : undefined;
  const date = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(k) ?? '') ? str(k) : undefined);
  return {
    id: r.id.slice(0, 100),
    title: str('title') ?? '',
    author: str('author'),
    source: str('source', 100),
    status,
    started: date('started'),
    finished: date('finished'),
    rating,
    notes: str('notes', 10_000),
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string').slice(0, 30).map((t) => t.slice(0, 50)) : undefined,
    bookId: str('bookId', 100),
    part: str('part', 1000),
    progress: typeof r.progress === 'number' && r.progress >= 0 && r.progress <= 100 ? Math.round(r.progress) : undefined,
    collection: str('collection'),
    created: str('created', 40) ?? (r.updated as string),
    updated: (r.updated as string).slice(0, 40),
    deleted: r.deleted === true ? true : undefined,
  };
}

export interface Privacy {
  hidden: boolean;
  /** Lock keys that must be unlocked (Face ID) to show the entry. */
  locks: string[];
}

/** The lock key for the entry of a deleted locked book. */
export const entryLockKey = (e: LogEntry) => `log:${e.id}`;

/** How private an entry is (undefined: not at all), from its book or, for deleted books, the entry itself. */
export function privacyOf(e: LogEntry, books: Map<string, Privacy>): Privacy | undefined {
  const p = e.bookId ? books.get(e.bookId) : undefined;
  if (p) return p;
  if (e.private === 'hidden') return { hidden: true, locks: [] };
  if (e.private === 'locked') return { hidden: false, locks: [entryLockKey(e)] };
  return undefined;
}

/**
 * Books are about to be deleted: their log entries stay, as private as the books were (hidden or
 * locked), so deleting a private book doesn't put its title on show or send it to OneDrive.
 */
export async function keepPrivateWhenDeleted(bookIds: string[]): Promise<void> {
  const priv = await privateBooks();
  const ids = new Set(bookIds);
  const changes = (await liveEntries())
    .filter((e) => e.bookId && ids.has(e.bookId) && priv.has(e.bookId))
    .map((e): LogEntry => ({ ...e, private: priv.get(e.bookId!)!.hidden ? 'hidden' : 'locked' }));
  if (changes.length) await saveEntries(changes);
}

/** Removes the entries for these books (used when hidden folders are deleted for a lost password). */
export async function forgetEntriesFor(bookIds: string[]): Promise<void> {
  const ids = new Set(bookIds);
  for (const e of await liveEntries()) if (e.bookId && ids.has(e.bookId)) await deleteEntry(e);
}

/**
 * Books whose log entries stay private: locked books, and books in locked or hidden folders.
 * Their entries aren't sent to OneDrive, and only show in the log while they're unlocked/shown.
 */
export async function privateBooks(): Promise<Map<string, Privacy>> {
  const [{ listBooks, listFolders }, { isHiddenIn, lockedIn }] = await Promise.all([import('../storage/db'), import('../book/folderTree')]);
  const folders = await listFolders();
  const out = new Map<string, Privacy>();
  for (const b of await listBooks()) {
    const hidden = isHiddenIn(folders, b.folderId);
    const locks = [...lockedIn(folders, b.folderId), ...(b.locked ? [b.id] : [])];
    if (hidden || locks.length) out.set(b.id, { hidden, locks });
  }
  return out;
}
