import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Folder } from '../book/types';
import { pathName } from '../book/folderTree';
import {
  checkPassword,
  deleteHiddenFolders,
  hasPassword,
  hideAgain,
  isRevealed,
  MIN_PASSWORD_LENGTH,
  onHiddenChange,
  reveal,
  setPassword,
} from '../security/hiddenFolders';

const DOT = '\u2022';

/**
 * Phones offer to save anything that looks like a password: a password field, or (on iPhone) a
 * text field styled to show dots. So this box never holds the real password at all: it holds one
 * dot per character, and the real characters are kept here. There's nothing for the phone to save.
 */
function SecretInput({
  value,
  onChange,
  onEnter,
  autoFocus,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  autoFocus?: boolean;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (caret.current !== null && ref.current && document.activeElement === ref.current) {
      ref.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  });

  return (
    <input
      ref={ref}
      type="text"
      aria-label={label}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      data-1p-ignore=""
      data-lpignore="true"
      data-bwignore=""
      data-form-type="other"
      autoFocus={autoFocus}
      value={DOT.repeat(value.length)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onEnter) {
          e.preventDefault();
          onEnter();
        }
      }}
      onChange={(e) => {
        // Work out what changed: the new characters are the ones that aren't dots, and they end at
        // the caret. Whatever dots went missing were deleted just before them.
        const shown = e.target.value;
        const end = e.target.selectionStart ?? shown.length;
        const added = [...shown].filter((c) => c !== DOT).join('');
        const start = Math.max(0, end - added.length);
        const removed = value.length - (shown.length - added.length);
        caret.current = start + added.length;
        onChange(value.slice(0, start) + added + value.slice(start + Math.max(0, removed)));
      }}
    />
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Hidden-folders password. `set`: choose one (when hiding the first folder). `change`: needs the
 * current one. `enter`: shows hidden folders; offers "Forgot password?", whose only way out is
 * deleting the hidden folders and their books.
 */
export function PasswordDialog({ mode, onDone, onClose }: { mode: 'set' | 'enter' | 'change'; onDone: () => void; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  const ready = !busy && pw.length >= (mode === 'enter' ? 1 : MIN_PASSWORD_LENGTH);
  const submit = async () => {
    if (!ready) return;
    setError(null);
    setBusy(true);
    try {
      if (mode === 'enter') {
        if (!(await reveal(pw))) {
          setError("That isn't the password.");
          return;
        }
      } else {
        if (mode === 'change' && !(await checkPassword(current))) {
          setError("The current password isn't right.");
          return;
        }
        if (pw !== again) {
          setError("The two passwords don't match.");
          return;
        }
        await setPassword(pw);
      }
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (forgot) {
    return (
      <Modal title="Forgot the password?" onClose={onClose}>
        <p>
          There's no way to show hidden folders without the password. What you can do is <strong>delete every hidden folder and all the books in
          them</strong>, which also clears the password so you can set a new one.
        </p>
        <p className="muted small">Folders that aren't hidden, and books outside hidden folders, are kept. This can't be undone.</p>
        <label className="field">
          <span>Type DELETE to confirm</span>
          <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoCapitalize="characters" />
        </label>
        {error && <p className="error-box">{error}</p>}
        <div className="row">
          <button
            className="btn danger-solid"
            disabled={confirmText.trim().toUpperCase() !== 'DELETE' || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await deleteHiddenFolders();
                onDone();
              } catch (err) {
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            Delete hidden folders and their books
          </button>
          <button className="btn" onClick={() => setForgot(false)}>Back</button>
        </div>
      </Modal>
    );
  }

  const title = mode === 'set' ? 'Set a password for hidden folders' : mode === 'change' ? 'Change password' : 'Show hidden folders';
  return (
    <Modal title={title} onClose={onClose}>
      <div className="password-form">
        {mode === 'set' && (
          <p className="muted small">
            You'll need it to show hidden folders again. There's no way to recover it: if you forget it, the only option is to delete the hidden
            folders and their books.
          </p>
        )}
        {mode === 'change' && (
          <label className="field">
            <span>Current password</span>
            <SecretInput label="Current password" value={current} onChange={setCurrent} onEnter={() => void submit()} />
          </label>
        )}
        <label className="field">
          <span>{mode === 'enter' ? 'Password' : 'New password'}</span>
          <SecretInput label={mode === 'enter' ? 'Password' : 'New password'} autoFocus value={pw} onChange={setPw} onEnter={() => void submit()} />
        </label>
        {mode !== 'enter' && (
          <label className="field">
            <span>Type it again</span>
            <SecretInput label="Type it again" value={again} onChange={setAgain} onEnter={() => void submit()} />
          </label>
        )}
        {error && <p className="error-box">{error}</p>}
        <div className="row">
          <button className="btn primary" type="button" onClick={() => void submit()} disabled={!ready}>
            {busy ? 'Checking…' : mode === 'enter' ? 'Show' : 'Save password'}
          </button>
          <button className="btn" type="button" onClick={onClose}>Cancel</button>
        </div>
        {mode === 'enter' && (
          <button type="button" className="link small" onClick={() => setForgot(true)}>Forgot password?</button>
        )}
      </div>
    </Modal>
  );
}

/** The hidden-folders part of the settings (cog) panel. */
export function HiddenFoldersSettings({ onChanged }: { onChanged: () => void }) {
  const [hasPw, setHasPw] = useState<boolean | null>(null);
  const [revealed, setRevealed] = useState(isRevealed());
  const [dialog, setDialog] = useState<'enter' | 'change' | null>(null);

  useEffect(() => {
    void hasPassword().then(setHasPw);
    return onHiddenChange(() => {
      setRevealed(isRevealed());
      void hasPassword().then(setHasPw);
    });
  }, []);

  return (
    <div className="setting-row hidden-settings">
      <span>Hidden folders</span>
      {hasPw === false ? (
        <p className="muted small">To hide a folder, choose Hide from its ⋯ menu. You'll set a password then.</p>
      ) : revealed ? (
        <>
          <p className="muted small">Showing until you leave the app.</p>
          <button
            className="btn"
            onClick={() => {
              hideAgain();
              onChanged();
            }}
          >
            Hide them again
          </button>
          <button className="btn" onClick={() => setDialog('change')}>Change password</button>
        </>
      ) : (
        <button className="btn" onClick={() => setDialog('enter')} disabled={hasPw === null}>Show hidden folders</button>
      )}
      {dialog && (
        <PasswordDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Choose a folder for a book. */
/** Where to move a book or folder: the library, any folder (shown with its path), or a new folder. */
export function MoveDialog({
  title,
  current,
  folders,
  onMove,
  onClose,
}: {
  title: string;
  current: string | undefined; // the folder it's in now
  folders: Folder[];
  onMove: (folderId: string | null) => void;
  onClose: () => void;
}) {
  const options = folders.map((f) => ({ f, path: pathName(folders, f.id) })).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <Modal title={title} onClose={onClose}>
      <ul className="export-list">
        <li>
          <button className="export-item" disabled={!current} onClick={() => onMove(null)}>
            <span className="export-label">Library</span>
            <span className="muted small">Not in a folder</span>
          </button>
        </li>
        {options.map(({ f, path }) => (
          <li key={f.id}>
            <button className="export-item" disabled={current === f.id} onClick={() => onMove(f.id)}>
              <span className="export-label">{path}</span>
              <span className="muted small">{[f.locked && 'Locked', f.hidden && 'Hidden'].filter(Boolean).join(' · ') || 'Folder'}</span>
            </button>
          </li>
        ))}
        <li>
          <button
            className="export-item"
            onClick={() => {
              const name = prompt('New folder name');
              if (name?.trim()) onMove(`new:${name.trim()}`);
            }}
          >
            <span className="export-label">New folder…</span>
            <span className="muted small">Create a folder here and move it in</span>
          </button>
        </li>
      </ul>
    </Modal>
  );
}
