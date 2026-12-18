// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { deleteFolder, deleteFolderAndBooks, listBooks, listFolders, putBook, putFolder } from '../storage/db';
import { importItems, itemsFromZip, type ImportItem } from '../book/folderImport';
import { chain, isHiddenIn, lockedIn, pathName, wouldLoop } from '../book/folderTree';
import type { Folder } from '../book/types';

const ink = (title: string) => new File([`# title: ${title}\nHello.\n-> END\n`], `${title}.ink`);
const item = (path: string, file: File): ImportItem => ({ dirs: path ? path.split('/') : [], file });

describe('folder tree', () => {
  const a: Folder = { id: 'a', name: 'A', created: '', hidden: true };
  const b: Folder = { id: 'b', name: 'B', created: '', parentId: 'a', locked: true };
  const c: Folder = { id: 'c', name: 'C', created: '', parentId: 'b' };
  const all = [a, b, c];
  it('follows parents and inherits hidden/locked', () => {
    expect(chain(all, 'c').map((f) => f.id)).toEqual(['c', 'b', 'a']);
    expect(pathName(all, 'c')).toBe('A › B › C');
    expect(isHiddenIn(all, 'c')).toBe(true);
    expect(lockedIn(all, 'c')).toEqual(['b']);
    expect(wouldLoop(all, 'a', 'c')).toBe(true);
    expect(wouldLoop(all, 'c', 'a')).toBe(false);
  });
  it('survives a loop in the data', () => {
    expect(chain([{ id: 'x', name: 'X', created: '', parentId: 'y' }, { id: 'y', name: 'Y', created: '', parentId: 'x' }], 'x')).toHaveLength(2);
  });
});

describe('folder import', () => {
  it('creates nested folders, skips duplicates and non-books, and reuses folders on re-import', async () => {
    const items = [
      item('Smashwords', ink('Top Book')),
      item('Smashwords/Fantasy', ink('Dragon Road')),
      item('Smashwords/Fantasy/Series A', ink('Part One')),
      item('Smashwords/Fantasy', new File(['x'], 'cover.jpg')),
      item('Smashwords/.hidden', ink('Secret')),
    ];
    const s1 = await importItems(items, undefined);
    expect(s1).toMatchObject({ books: 3, folders: 3, skipped: 0 });
    expect(s1.ignored).toEqual(['Smashwords/Fantasy/cover.jpg']);
    const folders = await listFolders();
    const series = folders.find((f) => f.name === 'Series A')!;
    expect(pathName(folders, series.id)).toBe('Smashwords › Fantasy › Series A');
    const books = await listBooks();
    expect(books.find((b) => b.manifest.title === 'Part One')?.folderId).toBe(series.id);

    const s2 = await importItems([...items, item('Smashwords/Fantasy', ink('New One'))], undefined);
    expect(s2).toMatchObject({ books: 1, folders: 0, skipped: 3 });
    expect((await listFolders()).length).toBe(3);
  });

  it('reads a zipped folder, and leaves a single Pagefork book alone', async () => {
    const zip = new JSZip();
    zip.file('Shelf/a.ink', '# title: Zip A\nHi\n-> END\n');
    zip.file('Shelf/Sub/b.ink', '# title: Zip B\nHi\n-> END\n');
    zip.file('__MACOSX/Shelf/._a.ink', 'junk');
    const f = new File([await zip.generateAsync({ type: 'blob' })], 'Shelf.zip');
    const items = (await itemsFromZip(f))!;
    expect(items.map((i) => [...i.dirs, i.file.name].join('/')).sort()).toEqual(['Shelf/Sub/b.ink', 'Shelf/a.ink']);

    const loose = new JSZip();
    loose.file('a.ink', 'x');
    loose.file('Sub/b.ink', 'y');
    const looseItems = (await itemsFromZip(new File([await loose.generateAsync({ type: 'blob' })], 'My Books.zip')))!;
    expect(looseItems.every((i) => i.dirs[0] === 'My Books')).toBe(true);

    const book = new JSZip();
    book.file('manifest.json', '{}');
    book.file('story.json', '{}');
    expect(await itemsFromZip(new File([await book.generateAsync({ type: 'blob' })], 'b.zip'))).toBeNull();
  });

  it('deleting a folder moves its contents up; deleting with books removes everything inside', async () => {
    const p: Folder = { id: 'p', name: 'P', created: '' };
    const m: Folder = { id: 'm', name: 'M', created: '', parentId: 'p' };
    const k: Folder = { id: 'k', name: 'K', created: '', parentId: 'm' };
    for (const f of [p, m, k]) await putFolder(f);
    const mk = (id: string, folderId: string) => ({ id, manifest: { id, title: id, author: '', created: '', modified: '' } as never, storyJson: '{}', source: null, cover: null, assets: [], folderId });
    await putBook(mk('inM', 'm'));
    await putBook(mk('inK', 'k'));
    await deleteFolder('m');
    const fs = await listFolders();
    expect(fs.find((f) => f.id === 'k')?.parentId).toBe('p');
    expect((await listBooks()).find((b) => b.id === 'inM')?.folderId).toBe('p');
    await deleteFolderAndBooks('p');
    expect((await listFolders()).some((f) => ['p', 'k'].includes(f.id))).toBe(false);
    expect((await listBooks()).some((b) => ['inM', 'inK'].includes(b.id))).toBe(false);
  });
});
