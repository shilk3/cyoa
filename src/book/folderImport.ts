/**
 * Importing a whole folder of books, subfolders and all: picked with the browser's folder picker,
 * or as a .zip (on iPhone, Files can compress a folder into one: long-press → Compress).
 * Each subfolder becomes a Pagefork folder. Folders that already exist with the same name in the
 * same place are reused, and books already there (same title and author) are skipped, so
 * importing the same folder again only adds what's new.
 */
import JSZip from 'jszip';
import { listBooks, listFolders, putBook, putFolder } from '../storage/db';
import { parentOf } from './folderTree';
import { parseFile } from './ops';
import type { Folder } from './types';

export interface ImportItem {
  /** Folder names from the top of the import down to the file, e.g. ["Smashwords", "Fantasy"]. */
  dirs: string[];
  file: File;
}

export interface ImportSummary {
  books: number;
  folders: number;
  skipped: number; // already in the library
  ignored: string[]; // not book files
  failed: { name: string; error: string }[];
}

export const BOOK_FILE = /\.(epub|pagefork|inkbook|ink)$/i;
const JUNK = (segment: string) => segment.startsWith('.') || segment === '__MACOSX' || segment === 'Thumbs.db';

/** Splits "a/b/c.epub" into folders and a file name, dropping empty parts. */
function split(path: string): { dirs: string[]; name: string } {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return { dirs: parts.slice(0, -1), name: parts[parts.length - 1] ?? '' };
}

/** Files from `<input webkitdirectory>`: each has a path starting with the picked folder's name. */
export function itemsFromFolderPick(files: File[]): ImportItem[] {
  return files.map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    return { dirs: split(rel).dirs, file };
  });
}

/** Whether a zip is a single Pagefork book rather than a folder of books. */
export function isBookZip(zip: JSZip): boolean {
  return !!zip.file('manifest.json') && !!zip.file('story.json');
}

/**
 * The books in a zipped folder, or null if the zip is a single Pagefork book. Everything goes
 * under one top folder: the zip's own top folder if it has exactly one, otherwise one named after
 * the zip.
 */
export async function itemsFromZip(file: File): Promise<ImportItem[] | null> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  if (isBookZip(zip)) return null;
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  const items: ImportItem[] = [];
  for (const e of entries) {
    const { dirs, name } = split(e.name);
    if (!name || [...dirs, name].some(JUNK)) continue;
    const blob = await e.async('blob');
    items.push({ dirs, file: new File([blob], name) });
  }
  const tops = new Set(items.map((i) => i.dirs[0] ?? ''));
  if (tops.size !== 1 || tops.has('')) {
    const root = file.name.replace(/\.zip$/i, '') || 'Imported';
    for (const i of items) i.dirs = [root, ...i.dirs];
  }
  return items;
}

/** Imports the items into `parentId` (or the main library), creating folders as needed. */
export async function importItems(
  items: ImportItem[],
  parentId: string | undefined,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummary> {
  const summary: ImportSummary = { books: 0, folders: 0, skipped: 0, ignored: [], failed: [] };
  const folders = await listFolders();
  const key = (folderId: string | undefined, title: string, author = '') => `${folderId ?? ''}|${title.trim().toLowerCase()}|${author.trim().toLowerCase()}`;
  const have = new Set((await listBooks()).map((b) => key(b.folderId, b.manifest.title, b.manifest.author)));

  const folderFor = async (dirs: string[]): Promise<string | undefined> => {
    let at = parentId;
    for (const raw of dirs) {
      const name = raw.trim().slice(0, 60) || 'Folder';
      let f = folders.find((x) => parentOf(folders, x) === at && x.name.toLowerCase() === name.toLowerCase());
      if (!f) {
        f = { id: crypto.randomUUID(), name, created: new Date().toISOString(), ...(at ? { parentId: at } : {}) } satisfies Folder;
        folders.push(f);
        await putFolder(f);
        summary.folders++;
      }
      at = f.id;
    }
    return at;
  };

  const books = items.filter((i) => {
    if ([...i.dirs, i.file.name].some(JUNK)) return false;
    if (BOOK_FILE.test(i.file.name)) return true;
    summary.ignored.push([...i.dirs, i.file.name].join('/'));
    return false;
  });
  let done = 0;
  onProgress?.(0, books.length);
  for (const item of books) {
    try {
      const folderId = await folderFor(item.dirs);
      const book = await parseFile(item.file);
      const k = key(folderId, book.manifest.title, book.manifest.author);
      if (have.has(k)) summary.skipped++;
      else {
        await putBook({ ...book, folderId });
        have.add(k);
        summary.books++;
      }
    } catch (e) {
      summary.failed.push({ name: [...item.dirs, item.file.name].join('/'), error: (e as Error).message });
    }
    onProgress?.(++done, books.length);
  }
  return summary;
}

/** "Imported 12 books into 3 new folders. 2 were already here." */
export function describeSummary(s: ImportSummary): string {
  const parts: string[] = [];
  parts.push(`Imported ${s.books} book${s.books === 1 ? '' : 's'}${s.folders ? ` and created ${s.folders} folder${s.folders === 1 ? '' : 's'}` : ''}.`);
  if (s.skipped) parts.push(`${s.skipped} ${s.skipped === 1 ? 'was' : 'were'} already here.`);
  if (s.ignored.length) parts.push(`${s.ignored.length} other file${s.ignored.length === 1 ? '' : 's'} left out (not books).`);
  if (s.failed.length) parts.push(`${s.failed.length} couldn't be read: ${s.failed.slice(0, 3).map((f) => f.name).join(', ')}${s.failed.length > 3 ? '…' : ''}.`);
  return parts.join(' ');
}
