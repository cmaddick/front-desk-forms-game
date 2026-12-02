# Front Desk — Access forms game

A self-hosted web game that teaches Microsoft Access form concepts (directed input, validation in the submit macro, naming, subforms and totals) for BTEC Level 3 IT Unit 2. Students play in the browser on school PCs, with a live class leaderboard that uses generated nicknames.

**Status:** milestone 3 is done. Level 1 is playable, students join a room with a generated nickname, and scores go to a live leaderboard. Rooms are made with `manage.py` until the teacher dashboard (milestone 4). Levels 2 and 3 need the Macro Builder (milestone 5).

- `SPEC.md` — the full build specification
- `CLAUDE.md` — standing instructions for Claude Code sessions working on this repo
- `docs/course-context.md` — background on the course, exam and teaching conventions
- `docs/engine.md` — how the game engine works and the formats it uses

## What's here so far

- `app/static/js/engine/` — the game engine (JavaScript, runs in the browser): expression interpreter, macro runner, D functions, the simulated bound form, the temp's shift and scoring
- `app/static/js/ui/` — the game screens: join, Design View, Property Sheet, wizards, Form View, the shift, the debrief and the leaderboard
- `app/static/js/net/` — talking to the server: joining, the score queue (retries quietly when offline) and the live board (event stream, with polling as a fallback)
- `app/static/js/main.js`, `app/static/js/boardPage.js`, `app/templates/`, `app/static/css/game.css` — the game page and the projector board page
- `app/__init__.py` — `create_app()` and the settings
- `app/routes_game.py` — the student routes and API (SPEC.md 9.4)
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

1. Make a room (until the teacher dashboard arrives):

   ```
   python manage.py create-room
   ```

   It prints a code such as `CK-4821`. Add `--levels level1` to open only some levels, or `--first-attempt-only` so only each student's first attempt counts. `python manage.py list-rooms` shows your rooms.

2. Start the app:

   ```
   flask --app app run --debug
   ```

3. Open `http://127.0.0.1:5000`, type the room code and pick a nickname. Students can also choose "Practise without joining a room": their scores then stay on their computer.

4. For the projector, open `http://127.0.0.1:5000/board/CK-4821` (with your room's code) and click Full screen.

`--debug` is for your own computer only, never the server. The database is `data/frontdesk.sqlite3` (set `DATA_DIR` to put it somewhere else). Open it with `sqlite3 data/frontdesk.sqlite3` to look inside.

## How the leaderboard works

- Each room's board has an Overall tab and a tab per open level. Higher scores rank first and time only breaks ties.
- Boards update live through a Server-Sent Events stream (`/api/rooms/<code>/stream`). If a school filter blocks the stream, the page asks for the board every 5 seconds instead.
- If the server can't be reached, the game carries on. Scores wait in the browser and are sent quietly when the connection comes back, and the board says "Leaderboard offline".
- The server refuses scores above 100, times under 15 seconds, levels that aren't open, and anything from a frozen or closed room. Each player can send 10 scores a minute.
- Rooms close by themselves after 24 hours.

## Running the tests

```
pytest
```

The browser tests start the app (or a plain file server, for the engine tests) on a free local port and drive headless Chromium. To poke at the engine by hand, serve the repo (`python -m http.server` from the repo root) and open `http://localhost:8000/tests/engine_page/` with the browser's developer tools: `window.engine` and `window.pack` are there.

The deployment and debugging instructions will be added to this README in milestone 7 (SPEC.md section 11).
