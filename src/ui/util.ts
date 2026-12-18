/**
 * Saves a file. On phones this opens the share sheet (e.g. "Save to Files" on iOS), because
 * plain downloads are unreliable in home-screen apps; elsewhere it's a normal download.
 */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return; // user closed the share sheet
    }
  }
  downloadBlob(blob, filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'book'
  );
}

export function navigate(hash: string): void {
  window.location.hash = hash;
}

export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // iOS greys out files whose extension it doesn't recognise (.inkbook, .ink), so callers may pass ''.
    if (accept) input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

/** Whether this browser can pick a whole folder (iPhone from iOS 18.4, and desktop browsers). */
export function canPickFolder(): boolean {
  if (typeof document === 'undefined') return false;
  return 'webkitdirectory' in document.createElement('input');
}

/** Picks a folder; resolves to every file in it and its subfolders (with webkitRelativePath set). */
export function pickFolder(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/** The name this person last used in an online game, remembered on this device. */
export function rememberedName(): string {
  try {
    return localStorage.getItem('inkbook:my-name') ?? '';
  } catch {
    return '';
  }
}

export function rememberName(name: string): void {
  try {
    localStorage.setItem('inkbook:my-name', name.trim());
  } catch {
    // Only a convenience.
  }
}

let lastLibraryRoute = '#/';

/** The library page last shown (the main library or a folder), so "Back" returns there. */
export function rememberLibraryRoute(hash: string): void {
  lastLibraryRoute = hash || '#/';
}

export function libraryRoute(): string {
  return lastLibraryRoute;
}
