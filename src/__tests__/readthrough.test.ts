// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { SwipeTracker } from '../ui/swipe';
import { dropWholeBookEntry, entryForBook, liveEntries, logOpened, logPartOpened } from '../tracker/log';
import { finishCount, getProgress, recordChoice, recordEnding, recordFinish } from '../storage/db';
import { StoryEngine } from '../ink/engine';
import { compileInk } from '../ink/compile';
import type { Book } from '../book/types';

describe('swipes', () => {
  const swipe = (points: [number, number, number][]) => {
    const t = new SwipeTracker();
    const [x0, y0, t0] = points[0];
    t.start(x0, y0, t0);
    for (const [x, y, ms] of points.slice(1, -1)) t.move(x, y, ms);
    const [x, y, ms] = points[points.length - 1];
    return t.end(x, y, ms);
  };
  it('turns on a short drag or a quick flick', () => {
    expect(swipe([[200, 300, 0], [180, 302, 100], [165, 303, 200]])).toBe(1); // 35px slow
    expect(swipe([[200, 300, 0], [192, 300, 20], [186, 301, 40]])).toBe(1); // 14px flick
    expect(swipe([[100, 300, 0], [120, 300, 30], [140, 300, 60]])).toBe(-1);
  });
  it('ignores taps, slow nudges and up/down movement', () => {
    expect(swipe([[200, 300, 0], [200, 300, 80]])).toBe(0);
    expect(swipe([[200, 300, 0], [195, 300, 300], [188, 300, 600]])).toBe(0); // 12px, slow
    expect(swipe([[200, 300, 0], [190, 340, 50], [170, 400, 100]])).toBe(0); // mostly vertical
  });
});

describe('read-throughs', () => {
  it('counts finishes, starting from endings found for books read before', async () => {
    await recordEnding('b1', 'good');
    await recordEnding('b1', 'bad');
    expect(finishCount(await getProgress('b1'))).toBe(2);
    expect(finishCount(await recordFinish('b1'))).toBe(3);
  });
  it('remembers choices made', async () => {
    await recordChoice('b2', 'start.c-0');
    await recordChoice('b2', 'start.c-0');
    expect((await getProgress('b2')).chosen).toEqual(['start.c-0']);
  });
  it('gives each choice the same key on every read-through', () => {
    const json = compileInk('Hi\n* [Left] L\n  -> END\n* [Right] R\n  -> END\n').storyJson!;
    const keys = () => {
      const e = new StoryEngine(json);
      e.continue();
      return e.choices.map((c) => c.key);
    };
    expect(keys()).toEqual(keys());
    expect(new Set(keys()).size).toBe(2);
  });
});

describe('omnibus e-books', () => {
  const book = { id: 'omni', kind: 'epub', manifest: { title: 'Box Set', author: 'A. Writer' } } as unknown as Book;
  const one = { href: 'one.xhtml', title: 'Book One' };
  const two = { href: 'two.xhtml#start', title: 'Book Two' };
  it('logs each book, and finishes the previous one on reaching the next', async () => {
    await logOpened(book);
    await dropWholeBookEntry(book.id);
    expect(await entryForBook(book.id)).toBeUndefined();
    await logPartOpened(book, one);
    expect((await entryForBook(book.id, one.href))?.status).toBe('reading');
    await logPartOpened(book, two, one);
    const first = await entryForBook(book.id, one.href);
    const second = await entryForBook(book.id, two.href);
    expect(first?.status).toBe('read');
    expect(second).toMatchObject({ title: 'Book Two', author: 'A. Writer', collection: 'Box Set', status: 'reading' });
    expect((await liveEntries()).filter((e) => e.bookId === book.id)).toHaveLength(2);
  });
});
