/**
 * Folders can sit inside other folders (`parentId`). These helpers answer questions about the
 * tree. A folder whose parent no longer exists counts as a top-level folder.
 */
import type { Folder } from './types';

export function byId(folders: Folder[]): Map<string, Folder> {
  return new Map(folders.map((f) => [f.id, f]));
}

/** The folder's parent id, or undefined when it is top-level (or its parent has gone). */
export function parentOf(folders: Folder[] | Map<string, Folder>, f: Folder): string | undefined {
  const map = folders instanceof Map ? folders : byId(folders);
  return f.parentId && map.has(f.parentId) ? f.parentId : undefined;
}

export function childrenOf(folders: Folder[], parentId: string | undefined): Folder[] {
  const map = byId(folders);
  return folders.filter((f) => parentOf(map, f) === parentId);
}

/** The folder and the folders it sits in, innermost first. Stops on a loop rather than hanging. */
export function chain(folders: Folder[] | Map<string, Folder>, id: string | undefined): Folder[] {
  const map = folders instanceof Map ? folders : byId(folders);
  const out: Folder[] = [];
  const seen = new Set<string>();
  let cur = id ? map.get(id) : undefined;
  while (cur && !seen.has(cur.id)) {
    out.push(cur);
    seen.add(cur.id);
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  return out;
}

/** Every folder inside this one, at any depth (not including itself). */
export function descendants(folders: Folder[], id: string): Set<string> {
  const out = new Set<string>();
  const walk = (pid: string) => {
    for (const f of folders) {
      if (f.parentId === pid && !out.has(f.id) && f.id !== id) {
        out.add(f.id);
        walk(f.id);
      }
    }
  };
  walk(id);
  return out;
}

/** Hidden if it, or any folder it's in, is hidden. */
export function isHiddenIn(folders: Folder[] | Map<string, Folder>, id: string | undefined): boolean {
  return chain(folders, id).some((f) => f.hidden);
}

/** Ids of the locked folders this folder sits in, itself included, outermost first. */
export function lockedIn(folders: Folder[] | Map<string, Folder>, id: string | undefined): string[] {
  return chain(folders, id)
    .filter((f) => f.locked)
    .map((f) => f.id)
    .reverse();
}

/** "Smashwords › Fantasy › Series A" */
export function pathName(folders: Folder[] | Map<string, Folder>, id: string | undefined): string {
  return chain(folders, id)
    .reverse()
    .map((f) => f.name)
    .join(' › ');
}

/** Whether moving folder `id` into `target` would put it inside itself. */
export function wouldLoop(folders: Folder[], id: string, target: string | undefined): boolean {
  if (!target) return false;
  return target === id || descendants(folders, id).has(target);
}
