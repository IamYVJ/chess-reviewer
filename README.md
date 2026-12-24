# Chess Reviewer

Paste a finished chess game and see every move marked, from brilliant to blunder, with the better move and the reason in plain words. The analysis runs in the visitor's own browser. Plain HTML, CSS and JavaScript modules: no build step, no server, no account.

## What it reads

- PGN from chess.com, Lichess, ChessBase, Scid and other programs, pasted, chosen as a file or dropped on the page. Clock times, comments, variations, set-up positions and files with thousands of games are all fine.
- JSON from chess.com's and Lichess's public game data.
- A bare list of moves, in short (`Nf3`), long (`Ng1-f3`) or engine (`g1f3`) notation, and with German, French, Spanish and other piece letters.

It does not read a link to a game, ChessBase's own binary files, or variants such as Chess960 and Crazyhouse. In each case it says what is wrong and what to do.

## How moves are rated

Stockfish scores each position. The score is turned into a winning chance with [Lichess's published curve](https://lichess.org/page/accuracy), and a move is judged by how many points of that chance it gives away: 5 for an inaccuracy, 10 for a mistake, 20 for a blunder. Moves that seem to give something away are read again, deeper, before their mark is final. The full table is on the site under **Ratings guide**, and the code is in `js/rate.js`.

| Mode | First look | Second look at doubtful moves |
|---|---|---|
| Quick | depth 12 | depth 16 |
| Standard | depth 16 | depth 18 |
| Deep | depth 20 | depth 22 |

## Models

Pick them under **Settings**. A model that is not part of the page is downloaded from the site the first time it is used, then kept in the browser (IndexedDB) until it is removed there.

| Model | Size | Reviews | As an opponent |
|---|---|---|---|
| Stockfish 19 small | 1.8 MB, part of the page | Far above any person | 1320 to 3190, or full strength |
| Stockfish 19 full | 99 MB | The strongest | 1320 to 3190, or full strength |
| Maia-2 | 42 MB with its runtime | No | 1000 to 2000, plays like a person |

Where the levels come from: Stockfish's are its own `UCI_Elo` setting, which its source describes as approximate and on the CCRL Blitz list, a rating list for computers. Maia-2's are the Lichess ratings of the people it learned from. The site says "about" for both, and neither was measured here.

## Playing on

**Play on from here**, under any move or engine line, starts a game from that position against the chosen bot. Move by dragging, by tapping two squares or by typing. **Take back** undoes your last move, and **Review this game** marks the whole game, with a way back to the first one.

Maia-2 chooses among its likely moves by chance, so games differ. It never learned the first moves of a game, so until move 6 it prefers known openings.

## Keys

| Key | Action |
|---|---|
| ← → | Step through the game, or through an engine line that is open |
| Home, End | Start and end of the game |
| N | Next mistake |
| F | Turn the board |
| Esc | Leave an engine line |

## Privacy

The game is never sent anywhere. A security policy in `index.html` stops the page from contacting any other site. The last review and the settings are kept in the browser's local storage under the prefix `chess-reviewer:`; the review can be deleted from the ratings guide. Downloaded models are kept in the IndexedDB database `chess-reviewer` and can be removed in the settings.

## Run it on your computer

Browsers do not load modules from a double-clicked file, so serve the folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Put it on GitHub Pages

Push the folder to a repository, then choose **Settings > Pages > Deploy from a branch**, `main`, `/ (root)`. Nothing else is needed. GitHub Pages can't send the headers that a multi-threaded engine needs, so the site runs several single-threaded engines side by side instead, each on a different position.

## Files

| Path | What it is |
|---|---|
| `index.html`, `css/` | The page and its look |
| `js/app.js` | The screens and controls |
| `js/games.js` | Reads every input format |
| `js/models.js` | The list of models, their downloads and levels |
| `js/engine.js`, `js/engine-worker.js` | Runs Stockfish in the background |
| `js/play.js`, `js/bot.js` | A game played on, and the bots |
| `js/maia-worker.js`, `js/maia-codec.js` | Runs Maia-2, and translates positions for it |
| `js/rate.js`, `js/explain.js` | Ratings, accuracy and the reasons in words |
| `js/board.js`, `js/pieces.js` | Draws the board |
| `data/openings.json` | Opening names, built by `tools/build-openings.mjs` |
| `engine/` | Stockfish.js 19, small single-threaded build, unmodified |
| `engine/full/` | Stockfish.js 19, full single-threaded build, cut into four parts, otherwise unmodified |
| `engine/maia/` | Maia-2 (rapid), stored in fewer bits, and ONNX Runtime Web |
| `licenses/` | Credits and licences of everything included |

## Tests

`npm test` checks the reader, the ratings and the bots' rules (Node 22 or later, nothing to install). `node tests/browser.cjs http://localhost:8000/` runs the whole site with the real engines; it needs Playwright.

## Licence

The site's own code is under the MIT licence, in `LICENSE`. The Stockfish engines in `engine/` are a separate program under the GNU GPL 3, which the page talks to only by passing it text commands. If you pass the site on, keep the engine's licence and the link to its source with it. Maia-2 and ONNX Runtime Web are under the MIT licence. Fonts, pieces and openings have licences of their own: see `licenses/credits.txt`.
