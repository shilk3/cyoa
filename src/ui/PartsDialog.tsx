import { useState } from 'react';
import type { NavItem } from 'epubjs';
import type { BookPart } from '../book/types';
import { Modal } from './FolderDialogs';

interface Row {
  href: string;
  label: string;
  depth: number;
}

function flatten(items: NavItem[], depth = 0): Row[] {
  return items.flatMap((i) => [{ href: i.href, label: i.label.trim(), depth }, ...(depth < 2 ? flatten(i.subitems ?? [], depth + 1) : [])]);
}

/**
 * A first guess at the books inside an omnibus: the top-level contents entries that have
 * chapters under them, when there are at least two.
 */
function guessParts(toc: NavItem[]): BookPart[] {
  const withChapters = toc.filter((i) => (i.subitems?.length ?? 0) > 0);
  return withChapters.length >= 2 ? withChapters.map((i) => ({ href: i.href, title: i.label.trim() })) : [];
}

/**
 * Marks where each book starts in an e-book that holds several (an omnibus or box set), so the
 * reading log can track them one by one. Picked from the table of contents.
 */
export function PartsDialog({ toc, parts, onSave, onClose }: { toc: NavItem[]; parts: BookPart[]; onSave: (parts: BookPart[]) => void; onClose: () => void }) {
  const rows = flatten(toc);
  const initial = parts.length ? parts : guessParts(toc);
  const [picked, setPicked] = useState<Map<string, string>>(() => new Map(initial.map((p) => [p.href, p.title])));

  const toggle = (r: Row) => {
    const next = new Map(picked);
    if (next.has(r.href)) next.delete(r.href);
    else next.set(r.href, r.label);
    setPicked(next);
  };
  const rename = (href: string, title: string) => setPicked(new Map(picked).set(href, title));
  // Keep the books in reading order (the contents order), whatever order they were ticked in.
  const chosen = rows.filter((r) => picked.has(r.href)).map((r) => ({ href: r.href, title: picked.get(r.href)!.trim() || r.label }));
  const unique = chosen.filter((p, i) => chosen.findIndex((q) => q.href === p.href) === i);

  return (
    <Modal title="Books in this e-book" onClose={onClose}>
      <p className="muted small">
        If this e-book holds several books, tick where each one starts. The reading log then tracks each book on its own, and
        reaching the next book marks the one before as read.
      </p>
      {rows.length === 0 ? (
        <p className="muted">This e-book has no table of contents to pick from.</p>
      ) : (
        <ul className="parts-list">
          {rows.map((r, i) => (
            <li key={`${r.href}-${i}`} style={{ paddingLeft: `${r.depth * 18}px` }}>
              {/* A book and its first chapter usually start at the same place: one tick box for both. */}
              {rows.findIndex((q) => q.href === r.href) < i ? (
                <span className="muted part-same">{r.label}</span>
              ) : (
                <label className="check-row">
                  <input type="checkbox" checked={picked.has(r.href)} onChange={() => toggle(r)} />
                  {picked.has(r.href) ? (
                    <input className="part-title" value={picked.get(r.href)} aria-label={`Title for ${r.label}`} onChange={(e) => rename(r.href, e.target.value)} />
                  ) : (
                    <span>{r.label}</span>
                  )}
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        {parts.length > 0 && (
          <button className="btn" onClick={() => onSave([])}>
            Track as one book
          </button>
        )}
        <button className="btn primary" disabled={unique.length < 2} onClick={() => onSave(unique)}>
          {unique.length < 2 ? 'Tick at least two books' : `Track ${unique.length} books`}
        </button>
      </div>
    </Modal>
  );
}
