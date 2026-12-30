export const INKBOOK_FORMAT_VERSION = 1;

export interface Manifest {
  format: 'inkbook';
  formatVersion: number;
  id: string;
  title: string;
  author: string;
  language: string;
  description: string;
  cover?: string;
  story: string;
  source?: string;
  storyRevision: number;
  created: string;
  modified: string;
}

export interface Asset {
  path: string; // e.g. "assets/map.png"
  mime: string;
  data: Blob;
}

/**
 * A book as stored in the library. Ink books have `storyJson` (and `source` when editable);
 * standard e-books have `kind: 'epub'` and keep the original file in `epub`.
 */
export interface Book {
  id: string;
  kind?: 'ink' | 'epub'; // missing on books saved before EPUB support: treat as 'ink'
  epub?: Blob | null;
  manifest: Manifest;
  storyJson: string | null;
  source: string | null;
  cover: Blob | null;
  assets: Asset[];
  /** Needs Face ID to open on this device. Not part of the book file, so exports never carry it. */
  locked?: boolean;
  /** The library folder it's in on this device (none = the main library). Not exported. */
  folderId?: string;
  /**
   * E-books holding several books (omnibus editions): where each one starts, so the reading log
   * can track them separately. Set on this device; not exported.
   */
  parts?: BookPart[];
}

export interface BookPart {
  /** Where it starts: a table-of-contents link inside the EPUB. Identifies the part. */
  href: string;
  title: string;
}

/** A library folder on this device. Locked folders need Face ID; hidden ones only show after the hidden-folders password. */
export interface Folder {
  id: string;
  name: string;
  /** The folder this one sits in; none for top-level folders. */
  parentId?: string;
  locked?: boolean;
  hidden?: boolean;
  created: string;
}

/** A pass-and-play game on one device. */
export interface PartyConfig {
  names: string[]; // character names
  people: string[]; // who's playing
  owners: (number | null)[]; // per character: index into people, or null when shared
  seed: number;
}

export interface SaveGame {
  bookId: string;
  slot: string; // "auto" or a user-named slot
  storyRevision: number;
  inkState: string;
  transcript: TranscriptEntry[];
  undo: UndoEntry[];
  updated: string;
  party?: PartyConfig;
}

export interface TranscriptEntry {
  kind: 'text' | 'choice';
  text: string;
  tags: string[];
}

export interface UndoEntry {
  inkState: string;
  transcriptLength: number;
}

export interface Progress {
  bookId: string;
  endings: string[]; // ending tag values discovered
  /** Story sections seen across all read-throughs, and how many the book has: "% read". */
  seen?: string[];
  total?: number;
  /** How many times the story has been read to an ending. */
  finishes?: number;
  /** Choices made on any read-through (Choice.key), for marking them on later ones. */
  chosen?: string[];
}

/** A highlighted passage in an e-book, with an optional note. Kept on this device. */
export interface Highlight {
  id: string;
  bookId: string;
  /** Where it is: an EPUB CFI range. */
  cfi: string;
  text: string;
  note?: string;
  /** The chapter it's in, for the list. */
  chapter?: string;
  /**
   * The same book on every device (book ids differ per device): its title and author, tidied.
   * Highlights synced from another device find their book by this.
   */
  bookKey?: string;
  bookTitle?: string;
  bookAuthor?: string;
  created: string;
  updated: string; // ISO time; the newer copy wins when syncing
  deleted?: boolean;
}

/** Reading position in a standard EPUB. */
export interface EpubPosition {
  bookId: string;
  cfi: string;
  percent: number | null;
  updated: string;
}

export const isEpub = (b: Book) => b.kind === 'epub';

/** An online multiplayer game this device is part of: how to talk to the server, plus the last state seen. */
export interface OnlineGame {
  code: string;
  playerId: string;
  token: string;
  title: string;
  bookId: string;
  storyJson: string;
  /** Last known state from the server, so the game shows straight away (and offline). */
  state: import('../online/api').GameState | null;
  updated: string;
}

export type ReadStatus = 'want' | 'reading' | 'read' | 'dnf';

/**
 * One book in the private reading log. It may be a book in the library (`bookId`) or any book
 * read elsewhere. Dates are YYYY-MM-DD. Deleted entries stay as tombstones (`deleted`) so a
 * deletion syncs to other devices instead of the entry coming back.
 */
export interface LogEntry {
  id: string;
  title: string;
  author?: string;
  source?: string; // where it's from, e.g. Smashwords
  status: ReadStatus;
  started?: string;
  finished?: string;
  rating?: number; // 1–5
  notes?: string;
  tags?: string[];
  bookId?: string;
  /** How far through, 0–100: kept up to date for books read in Pagefork, or set by hand. */
  progress?: number;
  /** One of several books inside the e-book `bookId` (its BookPart.href). */
  part?: string;
  /** The omnibus a part belongs to (its title), shown with the entry. */
  collection?: string;
  /**
   * Set when a private book is deleted, so its entry stays as private as the book was: 'hidden'
   * (it was in a hidden folder) or 'locked'. Such entries are never sent to OneDrive.
   */
  private?: 'hidden' | 'locked';
  created: string;
  updated: string; // ISO time; the newer copy wins when syncing
  deleted?: boolean;
}
