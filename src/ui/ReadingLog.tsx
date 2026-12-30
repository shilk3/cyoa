import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LogEntry, ReadStatus } from '../book/types';
import { completeness, deleteEntry, fillProgress, liveEntries, newEntry, onLogChange, privacyOf, privateBooks, saveEntries, STATUS_LABEL, toCsv, today } from '../tracker/log';
import { clientId, disconnect, enableSync, isConnected, isSignedIn, setClientId, signIn } from '../tracker/onedrive';
import { onSyncState, syncNow, syncState, type SyncState } from '../tracker/sync';
import { isUnlocked, markUnlocked, onLockChange, verifyUser } from '../security/faceLock';
import { isRevealed, onHiddenChange } from '../security/hiddenFolders';
import { DropPanel } from './DropPanel';
import { Modal } from './FolderDialogs';
import { Icon, ToolButton } from './icons';
import { LibraryButton } from './LibraryButton';
import { navigate } from './util';

const ORDER: ReadStatus[] = ['reading', 'read', 'want', 'dnf'];
type Filter = ReadStatus | 'all';
/** Books in hidden folders (only ever shown while hidden folders are shown). */
type HiddenFilter = 'with' | 'only' | 'without';
type Sort = 'recent' | 'most' | 'least' | 'title' | 'author';
const SORT_KEY = 'pagefork:log-sort';

function formatDate(d?: string): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function sortKey(e: LogEntry): string {
  return e.finished ?? e.started ?? e.created.slice(0, 10);
}

/** Your private reading log: books read in Pagefork and anywhere else. */
export function ReadingLog() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [lockedCount, setLockedCount] = useState(0);
  /** Locks to open (with Face ID) to show the entries of locked books. */
  const [lockKeys, setLockKeys] = useState<string[]>([]);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  /** Entries for hidden books (books in hidden folders, or deleted ones that were). */
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<Filter>('all');
  const [author, setAuthor] = useState('');
  const [hiddenFilter, setHiddenFilter] = useState<HiddenFilter>('with');
  const [sort, setSortState] = useState<Sort>(() => (localStorage.getItem(SORT_KEY) as Sort | null) ?? 'recent');
  const setSort = (v: Sort) => {
    setSortState(v);
    localStorage.setItem(SORT_KEY, v);
  };
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<LogEntry | null>(null);
  const [showSync, setShowSync] = useState(false);
  const [sync, setSync] = useState<SyncState>(syncState());
  const [problem, setProblem] = useState<string | null>(() => {
    try {
      const p = sessionStorage.getItem('pagefork:onedrive-problem');
      sessionStorage.removeItem('pagefork:onedrive-problem');
      return p;
    } catch {
      return null;
    }
  });

  const refresh = useCallback(async () => {
    const [all, priv] = await Promise.all([liveEntries(), privateBooks()]);
    let locked = 0;
    const keys = new Set<string>();
    const hidden = new Set<string>();
    const visible = all.filter((e) => {
      const p = privacyOf(e, priv);
      if (!p) return true;
      if (p.hidden && !isRevealed()) return false; // say nothing at all about hidden books
      if (!p.locks.every(isUnlocked)) {
        locked++;
        p.locks.forEach((k) => keys.add(k));
        return false;
      }
      if (p.hidden) hidden.add(e.id);
      return true;
    });
    setLockedCount(locked);
    setLockKeys([...keys]);
    setHiddenIds(hidden);
    setEntries(visible);
  }, []);

  useEffect(() => {
    void refresh();
    void fillProgress(); // books read before progress was kept
    const offs = [onLogChange(() => void refresh()), onHiddenChange(() => void refresh()), onLockChange(() => void refresh()), onSyncState(() => setSync(syncState()))];
    if (isConnected()) void syncNow();
    return () => offs.forEach((off) => off());
  }, [refresh]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: 0, reading: 0, read: 0, want: 0, dnf: 0 };
    for (const e of entries ?? []) {
      c.all++;
      c[e.status]++;
    }
    return c;
  }, [entries]);
  const year = String(new Date().getFullYear());
  const readThisYear = (entries ?? []).filter((e) => e.status === 'read' && e.finished?.startsWith(year)).length;

  const authors = [...new Set((entries ?? []).map((e) => e.author?.trim()).filter((a): a is string => !!a))].sort((a, b) => a.localeCompare(b));
  const showHiddenFilter = hiddenIds.size > 0 && isRevealed();
  const q = query.trim().toLowerCase();
  const shown = (entries ?? [])
    .filter((e) => filter === 'all' || e.status === filter)
    .filter((e) => !author || e.author?.trim() === author)
    .filter((e) => !showHiddenFilter || hiddenFilter === 'with' || (hiddenFilter === 'only') === hiddenIds.has(e.id))
    .filter((e) => !q || [e.title, e.author, e.source, e.collection, e.notes, ...(e.tags ?? [])].some((v) => v?.toLowerCase().includes(q)))
    .sort((a, b) => {
      const recent = ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || sortKey(b).localeCompare(sortKey(a));
      if (sort === 'most') return completeness(b) - completeness(a) || recent;
      if (sort === 'least') return completeness(a) - completeness(b) || recent;
      if (sort === 'title') return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || recent;
      if (sort === 'author') return (a.author ?? '\uffff').localeCompare(b.author ?? '\uffff', undefined, { sensitivity: 'base' }) || recent;
      return recent;
    });

  const sources = [...new Set((entries ?? []).map((e) => e.source).filter((s): s is string => !!s))].sort();

  const exportCsv = () => {
    const blob = new Blob([toCsv(entries ?? [])], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'reading-log.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  return (
    <div className="library reading-log">
      <div className="top-bar">
        <header className="toolbar">
          <LibraryButton to="#/" />
          <h1 className="toolbar-title">Reading log</h1>
          <div className="toolbar-actions">
            <ToolButton icon="cloud" label="OneDrive" active={showSync} onClick={() => setShowSync(!showSync)} />
            <ToolButton icon="plus" label="Add a book" primary onClick={() => setEditing(newEntry({ title: '', status: 'read', finished: today() }))} />
          </div>
        </header>
        {showSync && (
          <DropPanel onClose={() => setShowSync(false)}>
            <OneDrivePanel state={sync} />
          </DropPanel>
        )}
      </div>

      <main className="shelf-wrap log-wrap">
        {problem && (
          <p className="error-box">
            OneDrive: {problem}{' '}
            <button className="link small" onClick={() => setProblem(null)}>OK</button>
          </p>
        )}
        <SyncLine state={sync} onOpen={() => setShowSync(true)} />
        {entries === null ? (
          <p className="loading">Loading…</p>
        ) : entries.length === 0 && lockedCount === 0 ? (
          <div className="empty-state">
            <h2>Nothing logged yet</h2>
            <p>Books you open in Pagefork are added here as you read them. Add anything else you've read, from Smashwords or anywhere, with “Add a book”.</p>
            <button className="btn primary" onClick={() => setEditing(newEntry({ title: '', status: 'read', finished: today() }))}>Add a book</button>
          </div>
        ) : (
          <>
            <p className="log-stats">
              <strong>{readThisYear}</strong> read in {year} · <strong>{counts.reading}</strong> reading · <strong>{counts.read}</strong> read in all
            </p>
            <div className="chips" role="tablist" aria-label="Show">
              {(['all', ...ORDER] as Filter[]).map((f) => (
                <button key={f} role="tab" aria-selected={filter === f} className={`chip ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'All' : STATUS_LABEL[f]} <span className="chip-count">{counts[f]}</span>
                </button>
              ))}
            </div>
            <input className="log-search" type="search" placeholder="Search titles, authors, notes…" aria-label="Search the reading log" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="log-filters">
              <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="recent">Sort: by status, newest first</option>
                <option value="most">Sort: most complete</option>
                <option value="least">Sort: least complete</option>
                <option value="title">Sort: title</option>
                <option value="author">Sort: author</option>
              </select>
              {authors.length > 1 && (
                <select aria-label="Author" value={authors.includes(author) ? author : ''} onChange={(e) => setAuthor(e.target.value)}>
                  <option value="">All authors</option>
                  {authors.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              )}
              {showHiddenFilter && (
                <select aria-label="Hidden books" value={hiddenFilter} onChange={(e) => setHiddenFilter(e.target.value as HiddenFilter)}>
                  <option value="with">Including hidden books</option>
                  <option value="only">Only hidden books</option>
                  <option value="without">Without hidden books</option>
                </select>
              )}
            </div>
            <ul className="log-list">
              {shown.map((e) => (
                <li key={e.id}>
                  <button className="log-row" onClick={() => setEditing(e)}>
                    <span className="log-main">
                      <span className="log-title">{e.title || 'Untitled'}</span>
                      {(e.author || e.collection) && (
                        <span className="muted small">{[e.author, e.collection && `in ${e.collection}`].filter(Boolean).join(' · ')}</span>
                      )}
                      <span className="muted small">
                        {[
                          STATUS_LABEL[e.status],
                          e.progress !== undefined && e.status !== 'read' && e.status !== 'want' && `${e.progress}%`,
                          e.status === 'read' || e.status === 'dnf' ? formatDate(e.finished) : e.started && `since ${formatDate(e.started)}`,
                          e.source,
                          ...(e.tags ?? []),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {e.rating ? <Stars value={e.rating} /> : null}
                    {e.progress !== undefined && e.status !== 'read' && e.status !== 'want' && (
                      <span className="log-progress" role="img" aria-label={`${e.progress}% complete`}>
                        <span style={{ width: `${e.progress}%` }} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {shown.length === 0 && <p className="muted">Nothing matches.</p>}
            {lockedCount > 0 && (
              <div className="info-box small">
                {lockedCount} entr{lockedCount === 1 ? 'y is' : 'ies are'} for locked books, so not shown.{' '}
                <button
                  className="link"
                  onClick={async () => {
                    try {
                      setUnlockError(null);
                      await verifyUser();
                      lockKeys.forEach(markUnlocked);
                    } catch (e) {
                      setUnlockError((e as Error).message);
                    }
                  }}
                >
                  Show them (Face ID)
                </button>
                {unlockError && <p className="error-box">{unlockError}</p>}
              </div>
            )}
            <div className="row log-foot">
              <button className="btn small" onClick={exportCsv}>
                <Icon name="export" /> Download as spreadsheet (CSV)
              </button>
            </div>
          </>
        )}
      </main>
      {editing && <EntryDialog entry={editing} sources={sources} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Stars({ value }: { value: number }) {
  return (
    <span className="stars" aria-label={`${value} out of 5 stars`}>
      {'★'.repeat(value)}
      <span className="stars-off">{'★'.repeat(5 - value)}</span>
    </span>
  );
}

/** Add or edit one entry. */
export function EntryDialog({ entry, sources = [], isNew = !entry.title, onClose }: { entry: LogEntry; sources?: string[]; isNew?: boolean; onClose: () => void }) {
  const [e, setE] = useState<LogEntry>(entry);
  const [tags, setTags] = useState((entry.tags ?? []).join(', '));
  const up = (patch: Partial<LogEntry>) => setE((cur) => ({ ...cur, ...patch }));
  const setStatus = (status: ReadStatus) =>
    up({
      status,
      ...(status === 'read' || status === 'dnf' ? { finished: e.finished ?? today() } : {}),
      ...(status === 'reading' ? { started: e.started ?? today() } : {}),
    });

  const save = async () => {
    if (!e.title.trim()) return;
    const tagList = tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await saveEntries([
      {
        ...e,
        title: e.title.trim(),
        author: e.author?.trim() || undefined,
        source: e.source?.trim() || undefined,
        notes: e.notes?.trim() || undefined,
        tags: tagList.length ? tagList : undefined,
        finished: e.status === 'read' || e.status === 'dnf' ? e.finished : undefined,
      },
    ]);
    onClose();
  };

  const remove = async () => {
    if (!confirm(`Remove “${entry.title}” from your reading log?${entry.bookId ? ' (The book stays in your library.)' : ''}`)) return;
    await deleteEntry(entry);
    onClose();
  };

  const finishedish = e.status === 'read' || e.status === 'dnf';
  return (
    <Modal title={isNew ? 'Add to reading log' : 'Reading log'} onClose={onClose}>
      <div className="entry-form">
        <label className="field">
          <span>Title</span>
          <input value={e.title} autoFocus={isNew} onChange={(ev) => up({ title: ev.target.value })} disabled={!!entry.bookId && !entry.part} />
        </label>
        <label className="field">
          <span>Author</span>
          <input value={e.author ?? ''} onChange={(ev) => up({ author: ev.target.value })} />
        </label>
        <label className="field">
          <span>Where it's from</span>
          <input value={e.source ?? ''} list="log-sources" placeholder="e.g. Smashwords" onChange={(ev) => up({ source: ev.target.value })} />
          <datalist id="log-sources">
            {[...new Set(['Smashwords', ...sources])].map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <div className="field">
          <span>Status</span>
          <div className="chips">
            {ORDER.map((s) => (
              <button key={s} type="button" className={`chip ${e.status === s ? 'active' : ''}`} aria-pressed={e.status === s} onClick={() => setStatus(s)}>
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        <div className="row entry-dates">
          {e.status !== 'want' && (
            <label className="field">
              <span>Started</span>
              <input type="date" value={e.started ?? ''} onChange={(ev) => up({ started: ev.target.value || undefined })} />
            </label>
          )}
          {finishedish && (
            <label className="field">
              <span>{e.status === 'dnf' ? 'Stopped' : 'Finished'}</span>
              <input type="date" value={e.finished ?? ''} onChange={(ev) => up({ finished: ev.target.value || undefined })} />
            </label>
          )}
          {(e.status === 'reading' || e.status === 'dnf') && (
            <label className="field progress-field">
              <span>Progress %</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={e.progress ?? ''}
                onChange={(ev) => up({ progress: ev.target.value === '' ? undefined : Math.max(0, Math.min(100, Math.round(Number(ev.target.value)))) })}
              />
            </label>
          )}
        </div>
        <div className="field">
          <span>Rating</span>
          <div className="star-picker" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={e.rating === n}
                aria-label={`${n} star${n === 1 ? '' : 's'}`}
                className={`star ${(e.rating ?? 0) >= n ? 'on' : ''}`}
                onClick={() => up({ rating: e.rating === n ? undefined : n })}
              >
                ★
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>Tags (separate with commas)</span>
          <input value={tags} placeholder="e.g. fantasy, reread" onChange={(ev) => setTags(ev.target.value)} />
        </label>
        <label className="field">
          <span>Notes</span>
          <textarea rows={4} value={e.notes ?? ''} onChange={(ev) => up({ notes: ev.target.value })} />
        </label>
        <div className="row">
          <button className="btn primary" onClick={() => void save()} disabled={!e.title.trim()}>
            Save
          </button>
          <button className="btn" onClick={onClose}>Cancel</button>
          {entry.bookId && (
            <button className="btn" onClick={() => navigate(`#/read/${encodeURIComponent(entry.bookId!)}`)}>
              Open book
            </button>
          )}
          {!isNew && (
            <button className="btn danger-text" onClick={() => void remove()}>
              Remove
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ago(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function SyncLine({ state, onOpen }: { state: SyncState; onOpen: () => void }) {
  if (state.kind === 'off') return null;
  if (state.kind === 'signin') {
    return (
      <p className="info-box">
        OneDrive needs you to sign in again (Microsoft asks every day or so). Your changes are safe on this phone.{' '}
        <button className="btn small primary" onClick={() => void signIn({ silent: true })}>
          Reconnect
        </button>
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <p className="info-box">
        Couldn't sync with OneDrive: {state.message}{' '}
        <button className="link small" onClick={onOpen}>
          Details
        </button>
      </p>
    );
  }
  return <p className="muted small sync-line">{state.kind === 'syncing' ? 'Syncing with OneDrive…' : `Synced with OneDrive ${ago(state.at)}`}</p>;
}

function OneDrivePanel({ state }: { state: SyncState }) {
  const [id, setId] = useState(clientId());
  const [error, setError] = useState<string | null>(null);
  const connected = isConnected();
  const builtIn = !!import.meta.env.VITE_ONEDRIVE_CLIENT_ID;

  const connect = async () => {
    setError(null);
    try {
      if (!builtIn || id !== clientId()) setClientId(id);
      if (isSignedIn()) {
        // Already signed in (for importing from OneDrive): just switch syncing on.
        enableSync();
        await syncNow();
      } else {
        await signIn({ sync: true });
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="onedrive-panel">
      <h2>OneDrive</h2>
      {connected ? (
        <>
          <p className="small">
            Your reading log is saved to <strong>OneDrive › Apps › Pagefork</strong> (as <code>reading-log.json</code>, plus <code>reading-log.csv</code> to open in Excel), and kept in step
            on every device you connect.
          </p>
          <p className="muted small">
            {state.kind === 'ok' ? `Last synced ${ago(state.at)}.` : state.kind === 'syncing' ? 'Syncing…' : state.kind === 'signin' || state.kind === 'error' ? state.message : ''}
          </p>
          <div className="row">
            {state.kind === 'signin' ? (
              <button className="btn primary" onClick={() => void signIn({ silent: true })}>Reconnect</button>
            ) : (
              <button className="btn primary" onClick={() => void syncNow()} disabled={state.kind === 'syncing'}>Sync now</button>
            )}
            <button
              className="btn"
              onClick={() => {
                disconnect();
                void syncNow();
              }}
            >
              Disconnect
            </button>
          </div>
          <p className="muted small">Entries for locked books, and books in locked or hidden folders, stay on this device and aren't sent to OneDrive.</p>
        </>
      ) : (
        <>
          <p className="small">Keep your reading log in your own OneDrive, private to you, and the same on every device. Pagefork can only see its own folder there.</p>
          {!builtIn && (
            <label className="field">
              <span>App ID (from your Microsoft app registration)</span>
              <input value={id} onChange={(e) => setId(e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            </label>
          )}
          {error && <p className="error-box">{error}</p>}
          <button className="btn primary" onClick={() => void connect()} disabled={!id.trim()}>
            Connect OneDrive
          </button>
          <p className="muted small">You'll go to Microsoft to sign in, then come straight back here.</p>
        </>
      )}
    </div>
  );
}
