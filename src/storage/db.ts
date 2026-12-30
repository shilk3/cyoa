import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { descendants } from '../book/folderTree';
import type { Book, EpubPosition, Folder, Highlight, LogEntry, OnlineGame, Progress, SaveGame } from '../book/types';

interface CyoaDB extends DBSchema {
  books: { key: string; value: Book };
  saves: { key: [string, string]; value: SaveGame; indexes: { byBook: string } };
  progress: { key: string; value: Progress };
  positions: { key: string; value: EpubPosition };
  games: { key: string; value: OnlineGame };
  folders: { key: string; value: Folder };
  meta: { key: string; value: { key: string; value: unknown } };
  log: { key: string; value: LogEntry };
  highlights: { key: string; value: Highlight; indexes: { byBook: string } };
}

let dbPromise: Promise<IDBPDatabase<CyoaDB>> | null = null;

function db() {
  dbPromise ??= openDB<CyoaDB>('cyoa-reader', 6, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('books', { keyPath: 'id' });
        const saves = d.createObjectStore('saves', { keyPath: ['bookId', 'slot'] });
        saves.createIndex('byBook', 'bookId');
        d.createObjectStore('progress', { keyPath: 'bookId' });
      }
      if (oldVersion < 2) d.createObjectStore('positions', { keyPath: 'bookId' });
      if (oldVersion < 3) d.createObjectStore('games', { keyPath: 'code' });
      if (oldVersion < 4) {
        d.createObjectStore('folders', { keyPath: 'id' });
        d.createObjectStore('meta', { keyPath: 'key' });
      }
      if (oldVersion < 5) d.createObjectStore('log', { keyPath: 'id' });
      if (oldVersion < 6) d.createObjectStore('highlights', { keyPath: 'id' }).createIndex('byBook', 'bookId');
    },
  });
  return dbPromise;
}

export async function listBooks(): Promise<Book[]> {
  const books = await (await db()).getAll('books');
  return books.sort((a, b) => (b.manifest.modified ?? '').localeCompare(a.manifest.modified ?? ''));
}

export async function getBook(id: string): Promise<Book | undefined> {
  return (await db()).get('books', id);
}

export async function putBook(book: Book): Promise<void> {
  await (await db()).put('books', book);
}

export async function deleteBook(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['books', 'saves', 'progress', 'positions', 'highlights'], 'readwrite');
  await tx.objectStore('books').delete(id);
  const saveKeys = await tx.objectStore('saves').index('byBook').getAllKeys(id);
  for (const k of saveKeys) await tx.objectStore('saves').delete(k);
  await tx.objectStore('progress').delete(id);
  await tx.objectStore('positions').delete(id);
  // Highlights become bare "deleted" markers (no text, title or note), so the deletion syncs too.
  const now = new Date().toISOString();
  for (const h of await tx.objectStore('highlights').index('byBook').getAll(id)) {
    if (!h.deleted) await tx.objectStore('highlights').put({ id: h.id, bookId: h.bookId, cfi: '', text: '', created: h.created, updated: now, deleted: true });
  }
  await tx.done;
  window.dispatchEvent(new Event('pagefork:highlightschange'));
}

export async function getSave(bookId: string, slot: string): Promise<SaveGame | undefined> {
  return (await db()).get('saves', [bookId, slot]);
}

export async function listSaves(bookId: string): Promise<SaveGame[]> {
  return (await db()).getAllFromIndex('saves', 'byBook', bookId);
}

export async function putSave(save: SaveGame): Promise<void> {
  await (await db()).put('saves', save);
}

export async function deleteSave(bookId: string, slot: string): Promise<void> {
  await (await db()).delete('saves', [bookId, slot]);
}

export async function getProgress(bookId: string): Promise<Progress> {
  return (await (await db()).get('progress', bookId)) ?? { bookId, endings: [] };
}

/**
 * Adds sections the reader has now seen. `all` is every section the book has now, so sections
 * an author has since removed stop counting.
 */
export async function recordSeen(bookId: string, sections: Iterable<string>, all: string[]): Promise<Progress> {
  const p = await getProgress(bookId);
  const valid = new Set(all);
  const seen = new Set((p.seen ?? []).filter((s) => valid.has(s)));
  for (const s of sections) if (valid.has(s)) seen.add(s);
  const next = { ...p, seen: [...seen], total: all.length };
  await (await db()).put('progress', next);
  return next;
}

export async function recordEnding(bookId: string, ending: string): Promise<Progress> {
  const p = await getProgress(bookId);
  if (!p.endings.includes(ending)) p.endings.push(ending);
  await (await db()).put('progress', p);
  return p;
}

/** A read-through reached an ending. Books read before this was counted start from their endings found. */
export async function recordFinish(bookId: string): Promise<Progress> {
  const p = await getProgress(bookId);
  const next = { ...p, finishes: (p.finishes ?? p.endings.length) + 1 };
  await (await db()).put('progress', next);
  return next;
}

export async function recordChoice(bookId: string, key: string): Promise<Progress> {
  const p = await getProgress(bookId);
  if (p.chosen?.includes(key)) return p;
  const next = { ...p, chosen: [...(p.chosen ?? []), key] };
  await (await db()).put('progress', next);
  return next;
}

/** Times read to the end, counting books finished before this was recorded by their endings found. */
export function finishCount(p: Progress): number {
  return p.finishes ?? p.endings.length;
}

/** Every highlight on this device, deleted ones (kept for syncing) included. */
export async function listAllHighlights(): Promise<Highlight[]> {
  return (await db()).getAll('highlights');
}

export async function putHighlights(list: Highlight[]): Promise<void> {
  const tx = (await db()).transaction('highlights', 'readwrite');
  for (const h of list) await tx.store.put(h);
  await tx.done;
}

export async function getPosition(bookId: string): Promise<EpubPosition | undefined> {
  return (await db()).get('positions', bookId);
}

export async function putPosition(pos: EpubPosition): Promise<void> {
  await (await db()).put('positions', pos);
}

export async function listGames(): Promise<OnlineGame[]> {
  const games = await (await db()).getAll('games');
  return games.sort((a, b) => b.updated.localeCompare(a.updated));
}

export async function getGame(code: string): Promise<OnlineGame | undefined> {
  return (await db()).get('games', code);
}

export async function putGame(game: OnlineGame): Promise<void> {
  await (await db()).put('games', game);
}

export async function deleteGame(code: string): Promise<void> {
  await (await db()).delete('games', code);
}

export async function listFolders(): Promise<Folder[]> {
  const folders = await (await db()).getAll('folders');
  return folders.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getFolder(id: string): Promise<Folder | undefined> {
  return (await db()).get('folders', id);
}

export async function putFolder(folder: Folder): Promise<void> {
  await (await db()).put('folders', folder);
}

/**
 * Removes a folder. Its books and the folders inside it move up to where it was (the folder it
 * sat in, or the main library).
 */
export async function deleteFolder(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['folders', 'books'], 'readwrite');
  const folders = tx.objectStore('folders');
  const gone = await folders.get(id);
  const up = gone?.parentId && gone.parentId !== id && (await folders.get(gone.parentId)) ? gone.parentId : undefined;
  for (const b of await tx.objectStore('books').getAll()) {
    if (b.folderId === id) await tx.objectStore('books').put({ ...b, folderId: up });
  }
  for (const f of await folders.getAll()) {
    if (f.parentId === id) await folders.put({ ...f, parentId: up });
  }
  await folders.delete(id);
  await tx.done;
}

/** Removes a folder, every folder inside it, and every book in them, with their reading progress. */
export async function deleteFolderAndBooks(id: string): Promise<void> {
  const all = await listFolders();
  const ids = new Set([id, ...descendants(all, id)]);
  for (const b of await listBooks()) if (b.folderId && ids.has(b.folderId)) await deleteBook(b.id);
  const d = await db();
  for (const fid of ids) await d.delete('folders', fid);
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('meta', key))?.value as T | undefined;
}

export async function putMeta(key: string, value: unknown): Promise<void> {
  await (await db()).put('meta', { key, value });
}

export async function deleteMeta(key: string): Promise<void> {
  await (await db()).delete('meta', key);
}

/** Every reading-log entry, including deleted ones (tombstones). */
export async function listLog(): Promise<LogEntry[]> {
  return (await db()).getAll('log');
}

export async function putLogEntries(entries: LogEntry[]): Promise<void> {
  const tx = (await db()).transaction('log', 'readwrite');
  for (const e of entries) await tx.store.put(e);
  await tx.done;
}
