# Pagefork

Pagefork reads, writes and exports choose-your-own-adventure books written in [ink](https://www.inklestudios.com/ink/), and reads ordinary EPUB e-books too.

Pagefork uses ink, the open-source narrative scripting language by [inkle](https://www.inklestudios.com/), under the MIT licence. The `.pagefork` book format and the multiplayer conventions are Pagefork's own.

Everything runs in the browser. Books are stored on your device in IndexedDB, and no server is needed. You can install it to your phone's home screen, and it works offline.

## Features

**Library**
- Import `.epub`, `.pagefork` (or older `.inkbook`), `.ink` or compiled ink `.json` files, either with the file picker or by dropping them on the page
- **Import a whole folder**, subfolders and all (Import → Import a folder…, on iPhone from iOS 18.4 and in desktop browsers). Each subfolder becomes a Pagefork folder. On any phone you can also compress a folder in Files (long-press → Compress) and import the `.zip` with Import files…. Importing the same folder again only adds books that aren't already there.
- **Import from OneDrive** (Import → From OneDrive…): browse your OneDrive inside Pagefork and import a folder with its subfolders, or single books. (iPhone's own folder picker greys out OneDrive, Tresorit and other storage apps, so they can't be used with Import a folder…. For those, copy the folder to On My iPhone in Files first, or pick the book files themselves with Import files….) This asks Microsoft for read access to your OneDrive files the first time; it never changes anything outside Pagefork's own folder.
- Shows covers, reading progress and how many endings you've found
- Each book has Read/Continue plus a ⋯ menu with Edit, Export, Lock and Delete
- **Folders** (the + button → New folder), which can hold other folders: move books and folders with "Move to folder…" in their ⋯ menu. Locking or hiding a folder covers everything inside it. A folder can be **locked** (Face ID to open it or any book in it) and/or **hidden** (left out of the library until you enter the hidden-folders password in Settings, the cog). There's no way to recover that password; if it's forgotten, Settings offers to delete the hidden folders and their books. Hidden folders hide again whenever the app goes to the background.
- **Face ID lock** for individual books: a locked book's cover and title are hidden, and it needs Face ID (or Touch ID, or the device passcode) to open, edit, export or delete. Books re-lock whenever the app goes to the background. This is a privacy lock, not encryption, so a lost passkey can never cost you a book: use *Set up Face ID again* on the lock screen.

**Reading log** (the list button in the library)
- **Progress**: e-books show how far through you are (each book separately in an omnibus); story books show how much of all their text you've read across every read-through, so it keeps rising as you try new paths. For books read elsewhere, type it in. Sort by most or least complete, title or author
- A private record of what you've read: status (Reading, Read, Want to read, Didn't finish), dates, star rating, where it's from (e.g. Smashwords), tags and notes. Filter, search, and download it as a spreadsheet.
- Books you open in Pagefork are added automatically as Reading; reaching an ending of a choose-your-own-adventure book marks it Read. Add anything read elsewhere by hand, or use "Reading log…" in a book's ⋯ menu.
- Filter by status, by author, and (while hidden folders are shown) to only or without hidden books; search titles, authors and notes
- Deleting a book from the library keeps its log entry. If the book was locked or in a hidden folder, the entry stays just as private: hidden entries only show while hidden folders are shown, locked ones after Face ID, and neither goes to OneDrive. Deleting hidden folders because the password is lost also removes their books' log entries, so whoever sets the next password can't see them
- **Omnibus e-books** (box sets holding several books): at the top of the e-book's Contents, tap "Several books in this e-book?" and tick where each book starts (Pagefork guesses from the table of contents). Each book then gets its own log entry, and reaching the next book marks the one before as Read.
- **OneDrive sync** (cloud button): the log is saved to *OneDrive › Apps › Pagefork* as `reading-log.json` plus `reading-log.csv` for Excel, and kept the same on every device. Pagefork can only see its own app folder. Microsoft makes browser apps sign in again about once a day; until you tap Reconnect, changes stay safe on the device. Entries for locked books, and books in locked or hidden folders, stay on the device and aren't sent to OneDrive (and only show in the log while unlocked or shown).

**Reader**
- Shows each passage with its choices; your place is saved automatically after every choice
- Turn pages sideways like an e-reader (a short swipe or flick, or tap the left or right side; arrow keys on a computer), two pages side by side on big screens; choosing jumps to the page where the new text starts. Display → Layout switches to one scrolling page
- The library shows **% read**: the share of the book's sections you've seen across all your read-throughs (pass-and-play and online games count too), and how many times you've read it to an ending
- After reading a book to the end three times, Display → **Mark choices I've made before** shows which choices you've already tried, so you can find new paths
- *Back* undoes your last choice, the way you'd keep a finger in the page of a paper gamebook
- Named bookmarks
- A stats panel showing the story's variables
- Supports images, chapters, page clears and endings marked with tags

**Multiplayer books**
- A book can be written for several players (see *Writing multiplayer books* below). Each choice belongs to one character, and the characters' names are filled in from what the players chose.
- **Play together on this device** (pass-and-play): rename the characters, list who's playing and who plays whom, and the app says whose turn each choice is.
- **Play online with friends**: create a game, share the 6-character code or invite link, and each person plays on their own device. Players claim characters in the lobby; nobody can go past a choice until the right player has made it. Waiting phones check for new moves every few seconds and say "Your turn!" when it is.
- Fewer people than characters can play: unclaimed characters are shared, and each of their choices goes to a randomly picked player (the same pick on every device). Any multiplayer book can also be read solo.
- Sample: *The Clocktower Heist* (3 players).

**E-book reader** (standard `.epub` files)
- Turn pages with a swipe or by tapping the left or right side of the page (arrow keys on a computer)
- **Highlights and notes** (highlighter button): select text the same way in page and scroll layout, then Highlight or Add note. "All" lists them in book order with their chapter; tap one to go there, edit notes, or copy them all. Synced to OneDrive with the reading log (as `highlights.json`, plus `highlights.md` to read), and matched to the same book on your other devices by title and author. Deleting the book deletes them everywhere; highlights in private books stay on the device
- Dark mode works in every book, even ones that set their own text colours
- Switch between page and scroll layout, and change the text size
- Table of contents, chapter name and percentage read
- Your position is saved automatically

**Display**
- Light and dark themes, or follow your phone's or computer's setting (the default)
- Text size, line spacing (Compact, Normal, Relaxed) and margins (Narrow, Normal, Wide) for both kinds of book
- Page width on computers (Standard, Wide, Full); wide e-books show two pages side by side
- On phones the toolbar shows icons only, so it fits on one line

**Writer**
- Ink editor with syntax highlighting
- The story compiles as you type, with errors marked inline and listed under Problems (click one to jump to its line)
- Live preview with back, restart and a variable inspector
- Outline of knots and stitches
- Book details: title, author, description, cover, and images or audio to use in the story
- An Ink cheat sheet

**Export**

| Format | Use it for |
|---|---|
| `.pagefork` | This app. Includes the source, so the book can be edited. |
| `.pagefork` (read-only) | Sharing with readers. The source is left out. |
| `.html` | A single file that plays in any browser, with undo and autosave. |
| `.epub` | E-readers. The story is turned into numbered, linked sections ("turn to 12"). |
| `.ink` | Editing in [Inky](https://github.com/inkle/inky) or other ink tools. |
| `.json` | Game engines (Unity ink plugin, inkjs). |

EPUB export works by exploring every reachable state of the story. Stories whose state never settles, such as an endlessly incrementing counter, are refused with a message suggesting the HTML export instead.

## Tags understood by the reader

```
# title: My Book          top of file: default title
# author: Your Name       top of file: default author
# chapter: Part One       chapter heading
# clear                   start a fresh page
# image: assets/map.png   show an image added in the writer's Details tab
# class: whisper          style the line
# ending: good            mark an ending (counted in the library)
```

## Writing multiplayer books

```ink
# players: 3                       // preferred number of players
VAR player1 = "Wren the Locksmith"  // one name variable per character; the value is the default name
VAR player2 = "Pike the Lookout"
VAR player3 = "Sable the Talker"

{player1} picks the lock while {player2} keeps watch.
# chooser: 2                        // on its own line, before the choices: who makes this choice
* [{player2}: whistle a warning]
* [{player2}: stay quiet]
-
# chooser: any                      // anyone may choose; online, the first to pick wins
* [Run]
* [Hide]
```

A choice with no `# chooser` tag belongs to whoever chose last (player 1 at the start). Every device replays the same choices with the same random seed, so random text (`{~a|b}`) is the same for everyone.

**Writing books with an AI chatbot:** give [docs/WRITING-BOOKS-WITH-AI.md](docs/WRITING-BOOKS-WITH-AI.md) to any chatbot along with a topic and number of players, save its reply as a `.ink` file, and import it. The brief's example book is checked by the test suite.

## Online game server

Online games use a small API in `server/`, deployed to Vercel as the `cyoa-games` project (`npm run build:api` bundles it into `.vercel/output`), with a free Neon Postgres database. The server stores each game's story, names, seed, players and the list of choices, and replays the story to check each choice is made by the right player. Tables are created automatically on first use, and games untouched for 60 days are deleted.

- Database: set `DATABASE_URL` (a Neon connection string) on the Vercel project.
- Local development: `npm run dev:api` runs the same API on an in-memory Postgres at http://localhost:8787; build or run the app with `VITE_GAME_API=http://localhost:8787`.

## Using it on your phone

The app is published to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main`.

1. Open https://shilk3.github.io/cyoa/ in Safari (iPhone) or Chrome (Android).
2. Add it to your home screen: on iPhone, tap Share, then **Add to Home Screen**; on Android, open the menu and tap **Install app**.
3. Import books with **Import…**, which opens the Files app. Exports open the share sheet, where you can choose **Save to Files**.

Books are stored on the device, so each phone or browser has its own library. Use `.pagefork` export and import to move books between devices.

## Setting up OneDrive sync

OneDrive sync needs a (free) Microsoft app registration so Microsoft knows Pagefork is allowed to ask for sign-in:

1. Sign in to the [Microsoft Entra admin center](https://entra.microsoft.com) or [Azure portal](https://portal.azure.com) (needs an Azure account; the free one is enough).
2. **App registrations → New registration**. Name: `Pagefork`. Supported account types: *Accounts in any organizational directory and personal Microsoft accounts*. Redirect URI: platform **Single-page application (SPA)**, URL `https://shilk3.github.io/cyoa/`.
3. Under **API permissions**, add Microsoft Graph delegated permissions `Files.ReadWrite.AppFolder` (reading-log sync) and `Files.Read` (Import from OneDrive), plus `offline_access`, which is usually there already.
4. Copy the **Application (client) ID**. Either paste it into Pagefork (Reading log → cloud button → App ID, or Import → From OneDrive…), or build it in by setting `VITE_ONEDRIVE_CLIENT_ID` for the build. It isn't a secret.

## Development

```sh
npm install
npm run dev      # start a dev server
npm test         # run unit tests (vitest)
npm run build    # build static files into dist/ (deployable anywhere)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the app is put together, and `stories/` for sample books.
