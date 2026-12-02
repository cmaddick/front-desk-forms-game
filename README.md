# Front Desk — Access forms game

A self-hosted web game that teaches Microsoft Access form concepts (directed input, validation in the submit macro, naming, subforms and totals) for BTEC Level 3 IT Unit 2. Students play in the browser on school PCs, with a live class leaderboard that uses generated nicknames.

**Status:** milestone 2 is done: Level 1 is playable in the browser, offline (no leaderboard yet). Levels 2 and 3 need the Macro Builder (milestone 5).

- `SPEC.md` — the full build specification
- `CLAUDE.md` — standing instructions for Claude Code sessions working on this repo
- `docs/course-context.md` — background on the course, exam and teaching conventions
- `docs/engine.md` — how the game engine works and the formats it uses

## What's here so far

- `app/static/js/engine/` — the game engine (JavaScript, runs in the browser): expression interpreter, macro runner, D functions, the simulated bound form, the temp's shift and scoring
- `app/static/js/ui/` — the game screens: Design View, Property Sheet, wizards, Form View, the shift and the debrief
- `app/static/js/main.js`, `app/templates/game.html`, `app/static/css/game.css` — the game page
- `app/__init__.py`, `app/routes_game.py` — a small Flask app that serves the page, the scenario pack and `/healthz`
- `app/scenarios.py` — loads scenario packs and checks them against the schema
- `scenarios/cliffside.json` — the default Cliffside Climbing Wall scenario, with Levels 1–3
- `scenarios/schema.json` — the JSON schema every scenario pack must pass
- `tests/` — pytest tests, including the engine running in headless Chromium

## Playing it locally

After the setup below, run:

```
flask --app app run --debug
```

and open `http://127.0.0.1:5000`. `--debug` is for your own computer only, never the server. Your form is kept in the browser tab's session storage, so a refresh doesn't lose it.

## Running the tests

You need Python 3 (current release). On Windows (PowerShell):

```
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m playwright install chromium
pytest
```

On Linux or macOS, activate with `. .venv/bin/activate` instead.

The engine tests start a small local web server and open `tests/engine_page/index.html` in headless Chromium. To poke at the engine by hand, serve the repo (`python -m http.server` from the repo root) and open `http://localhost:8000/tests/engine_page/` with the browser's developer tools: `window.engine` and `window.pack` are there.

The setup, deployment and debugging instructions will be added to this README as the build progresses (SPEC.md section 11).
