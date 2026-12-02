# Front Desk — Access forms game

A self-hosted web game that teaches Microsoft Access form concepts (directed input, validation in the submit macro, naming, subforms and totals) for BTEC Level 3 IT Unit 2. Students play in the browser on school PCs, with a live class leaderboard that uses generated nicknames.

**Status:** milestone 6 is done. Levels 1–5 are playable: directed input, the submit macro, naming and Data Entry, subform linking and D-function totals. Students join a room with a generated nickname, scores go to a live leaderboard, and the teacher runs rooms from the dashboard at `/admin`. The Bonus navigation level is waiting on a decision (SPEC.md 16, item 7). Next is milestone 7: deployment.

- `SPEC.md` — the full build specification
- `CLAUDE.md` — standing instructions for Claude Code sessions working on this repo
- `docs/course-context.md` — background on the course, exam and teaching conventions
- `docs/engine.md` — how the game engine works and the formats it uses

## What's here so far

- `app/static/js/engine/` — the game engine (JavaScript, runs in the browser): expression interpreter, macro runner, D functions, the simulated bound form, the temp's shift and scoring
- `app/static/js/ui/` — the game screens: join, Design View, Property Sheet, wizards (Combo Box, Option Group, SubForm), the Macro Builder, the Expression Builder, the Tab Order dialog, Form View, the shift, the customer questions, the debrief and the leaderboard
- `app/static/js/net/` — talking to the server: joining, the score queue (retries quietly when offline) and the live board (event stream, with polling as a fallback)
- `app/static/js/main.js`, `app/static/js/boardPage.js`, `app/templates/`, `app/static/css/game.css` — the game page and the projector board page
- `app/__init__.py` — `create_app()` and the settings
- `app/routes_game.py` — the student routes and API (SPEC.md 9.4)
- `app/routes_admin.py`, `app/static/js/admin.js` — the teacher dashboard (SPEC.md 7)
- `app/db.py` — all the SQL, in one place
- `app/leaderboard.py` — ranks the board
- `app/nicknames.py` — the hand-checked word lists for nicknames
- `app/scenarios.py` — loads scenario packs and checks them against the schema
- `manage.py` — command-line helper (database, password hash, rooms)
- `scenarios/cliffside.json`, `scenarios/schema.json` — the default scenario and the schema every pack must pass
- `tests/` — pytest tests, including the engine and the game running in headless Chromium, and a 60-player load test

## Setting up

You need Python 3 (current release). On Windows (PowerShell):

```
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m playwright install chromium
python manage.py init-db
```

On Linux or macOS, activate with `. .venv/bin/activate` instead.

## Playing it locally

1. Choose an admin password and make its hash:

   ```
   python manage.py hash-password
   ```

2. Start the app with the hash and a session key. In PowerShell (single quotes matter, because the hash contains `$`):

   ```
   $env:ADMIN_PASSWORD_HASH = 'paste the hash here'
   $env:SECRET_KEY = 'any long random text'
   flask --app app run --debug
   ```

   On Linux or macOS use `export ADMIN_PASSWORD_HASH='...'` instead.

3. Open `http://127.0.0.1:5000/admin`, log in, and create a room. It gets a code such as `CK-4821`.

4. Students open `http://127.0.0.1:5000`, type the room code and pick a nickname. They can also choose "Practise without joining a room": their scores then stay on their computer.

5. For the projector, click **Show the board full screen** on the room's page (it opens `/board/CK-4821`), then click Full screen.

`--debug` is for your own computer only, never the server.

You can also make a room without the dashboard: `python manage.py create-room` (add `--levels level1` or `--first-attempt-only`), and `python manage.py list-rooms` lists them. The database is `data/frontdesk.sqlite3` (set `DATA_DIR` to put it somewhere else). Open it with `sqlite3 data/frontdesk.sqlite3` to look inside.

## How the leaderboard works

- Each room's board has an Overall tab and a tab per open level. Higher scores rank first and time only breaks ties.
- Boards update live through a Server-Sent Events stream (`/api/rooms/<code>/stream`). If a school filter blocks the stream, the page asks for the board every 5 seconds instead.
- If the server can't be reached, the game carries on. Scores wait in the browser and are sent quietly when the connection comes back, and the board says "Leaderboard offline".
- The server refuses scores above 100, times under 15 seconds, levels that aren't open, and anything from a frozen or closed room. Each player can send 10 scores a minute.
- Rooms close by themselves after 24 hours.

## The teacher dashboard

At `/admin`, after logging in with the admin password:

- **Create a room:** choose the open levels, and whether the best attempt or only the first attempt counts. New rooms default to best attempt; set `DEFAULT_ATTEMPT_MODE=first` to change that.
- **Run a room:**
  - **Freeze** shows "Final results" and stops new scores. **Reopen** undoes it.
  - **Close** ends the room.
  - **Clear scores** deletes every score but keeps the players.
- **Settings:** change the open levels and the attempt mode at any time.
- **Moderate:**
  - **Rename** gives a player one of three new generated nicknames; free text isn't allowed.
  - **Remove** takes a player off the board, and their browser can't send more scores.
  - **Delete** removes a single score.
- **Export CSV:** nickname, level, score and time in seconds for the score that counts for each player and level.
- **Most common mistakes:** for example "18 of 27 let Hours = 5 through", counted from each player's first attempt at a level. Deleting scores doesn't change these counts.

The login lasts 8 hours. The cookie is HttpOnly, SameSite=Strict and Secure, and login attempts are limited to 5 a minute and 30 an hour.

## Running the tests

```
pytest
```

The browser tests start the app (or a plain file server, for the engine tests) on a free local port and drive headless Chromium. To poke at the engine by hand, serve the repo (`python -m http.server` from the repo root) and open `http://localhost:8000/tests/engine_page/` with the browser's developer tools: `window.engine` and `window.pack` are there.

The deployment and debugging instructions will be added to this README in milestone 7 (SPEC.md section 11).
