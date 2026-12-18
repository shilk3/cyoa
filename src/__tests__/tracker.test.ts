// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanEntry, deleteEntry, liveEntries, mergeLogs, newEntry, saveEntries, toCsv } from '../tracker/log';
import { parseRemote, syncNow, syncState, LOG_FILE } from '../tracker/sync';
import { listLog, putBook, putFolder } from '../storage/db';
import type { LogEntry } from '../book/types';

describe('reading log', () => {
  it('merges by newest change, including deletions', () => {
    const a: LogEntry = { id: '1', title: 'Old', status: 'reading', created: 't', updated: '2026-01-01T00:00:00Z' };
    const b: LogEntry = { ...a, title: 'New', status: 'read', updated: '2026-02-01T00:00:00Z' };
    const c: LogEntry = { ...a, deleted: true, updated: '2026-03-01T00:00:00Z' };
    expect(mergeLogs([a], [b])[0].title).toBe('New');
    expect(mergeLogs([b], [a])[0].title).toBe('New');
    expect(mergeLogs([b], [c])[0].deleted).toBe(true);
  });

  it('writes a CSV that spreadsheets read safely', () => {
    const csv = toCsv([
      { id: '1', title: 'Commas, "quotes"', author: '=HYPERLINK("x")', status: 'read', finished: '2026-12-01', rating: 4, created: 'a', updated: 'a' },
      { id: '2', title: 'Gone', status: 'read', created: 'a', updated: 'a', deleted: true },
    ]);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"Commas, ""quotes"""');
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('cleans entries read from a file', () => {
    expect(cleanEntry({ title: 'no id' })).toBeNull();
    const e = cleanEntry({ id: 'x', updated: 'u', title: 'T', status: 'weird', rating: 9, started: 'not a date', tags: ['a', 3] })!;
    expect(e).toMatchObject({ id: 'x', title: 'T', status: 'read', rating: undefined, started: undefined, tags: ['a'] });
    expect(parseRemote('not json')).toEqual([]);
  });
});

describe('OneDrive sync', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A pretend OneDrive app folder. */
  function fakeDrive(files: Record<string, string>) {
    const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      if (u.hostname === 'download.example') return new Response(files[decodeURIComponent(u.pathname.slice(1))]);
      const m = u.pathname.match(/approot:\/([^:]+)(:\/content)?$/);
      if (!m) return new Response('?', { status: 400 });
      const name = decodeURIComponent(m[1]);
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-1');
      if (init.method === 'PUT') {
        files[name] = String(init.body);
        return new Response('{}', { status: 201 });
      }
      if (!(name in files)) return new Response('{}', { status: 404 });
      return Response.json({ '@microsoft.graph.downloadUrl': `https://download.example/${encodeURIComponent(name)}` });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('uploads the log, brings in other devices’ entries, and keeps private books out', async () => {
    localStorage.setItem('pagefork:onedrive-connected', '1');
    localStorage.setItem('pagefork:onedrive-tokens', JSON.stringify({ access: 'token-1', expires: Date.now() + 3_600_000 }));

    await putFolder({ id: 'secret', name: 'Secret', created: '', hidden: true });
    await putBook({ id: 'hb', manifest: { id: 'hb', title: 'Hidden Book' } as never, storyJson: '{}', source: null, cover: null, assets: [], folderId: 'secret' });
    const mine = newEntry({ title: 'Smashwords Gem', source: 'Smashwords', status: 'read', finished: '2026-11-02' });
    const hidden = newEntry({ title: 'Hidden Book', bookId: 'hb', status: 'reading' });
    await saveEntries([mine, hidden]);

    const other = { ...newEntry({ title: 'From iPad', status: 'reading' }), updated: '2030-01-01T00:00:00Z' };
    const files: Record<string, string> = { [LOG_FILE]: JSON.stringify({ app: 'Pagefork', version: 1, entries: [other] }) };
    fakeDrive(files);

    await syncNow();
    expect(syncState().kind).toBe('ok');
    const uploaded = parseRemote(files[LOG_FILE]).map((e) => e.title).sort();
    expect(uploaded).toEqual(['From iPad', 'Smashwords Gem']);
    expect(files['reading-log.csv']).toContain('Smashwords Gem');
    expect(files['reading-log.csv']).not.toContain('Hidden Book');
    expect((await liveEntries()).map((e) => e.title).sort()).toEqual(['From iPad', 'Hidden Book', 'Smashwords Gem']);

    // A deletion here reaches OneDrive as a tombstone.
    await deleteEntry(mine);
    await syncNow();
    const after = parseRemote(files[LOG_FILE]);
    expect(after.find((e) => e.id === mine.id)?.deleted).toBe(true);
    expect(files['reading-log.csv']).not.toContain('Smashwords Gem');
    expect((await listLog()).find((e) => e.id === mine.id)?.deleted).toBe(true);
  });

  it('asks to sign in again when the token has expired', async () => {
    localStorage.setItem('pagefork:onedrive-connected', '1');
    localStorage.setItem('pagefork:onedrive-tokens', JSON.stringify({ access: 'old', expires: 0 }));
    fakeDrive({});
    await syncNow();
    expect(syncState().kind).toBe('signin');
  });
});
