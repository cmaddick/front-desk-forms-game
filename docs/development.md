# Working on Front Desk

Notes for whoever works on this repo next, human or Claude Code. Read `CLAUDE.md` first.

## Where things are

| Area | Files |
|---|---|
| Flask app, settings, logging | `app/__init__.py` (`create_app()`, `__version__`) |
| Student pages and API | `app/routes_game.py` |
| Teacher dashboard API | `app/routes_admin.py` |
| All SQL, backup and restore | `app/db.py` |
| CSV downloads (teacher's export and a student's own results) | `app/csv_files.py` |
| Leaderboard ranking | `app/leaderboard.py` |
| Nickname word lists | `app/nicknames.py` (hand-checked; `tests/test_nicknames.py` blocks bad words) |
| Scenario pack loading and checks | `app/scenarios.py`, `scenarios/schema.json`, `scenarios/cliffside.json` |
| Game engine (no DOM) | `app/static/js/engine/` — see `docs/engine.md` |
| Game screens | `app/static/js/ui/` — `designView.js` (Design View), `propertySheet.js`, `wizards.js`, `macroBuilder.js` + `macroModel.js`, `expressionBuilder.js`, `formView.js`, `shiftView.js`, `questionsView.js`, `debrief.js`, `leaderboardView.js`, `resultsDownload.js` (a student's CSV download), `joinView.js`, `dialogs.js`, `designModel.js`, `dom.js`, `storage.js` |
| Talking to the server | `app/static/js/net/` — `api.js`, `player.js`, `scoreQueue.js` (offline queue), `boardClient.js` (SSE + polling) |
| Page entry points | `app/static/js/main.js` (game), `admin.js` (dashboard), `boardPage.js` (projector) |
| Templates and styles | `app/templates/`, `app/static/css/game.css` (one stylesheet, with colour tokens in `:root`) |
| Command-line helper | `manage.py` |
| Deployment | `Dockerfile`, `docker-compose.yml`, `gunicorn.conf.py`, `frontdesk.env.example`, `deploy/` |
| Releases | `.github/workflows/release.yml` and `.github/scripts/release_notes.py` (see `docs/releasing.md`) |
| Tests on GitHub | `.github/workflows/tests.yml`: pull requests into `main` and `release`, and before each release |
| `@claude` in issues and PRs | `.github/workflows/claude.yml` (needs the `CLAUDE_CODE_OAUTH_TOKEN` secret) |

Which levels the game lets you play is the `PLAYABLE` set in `app/static/js/main.js`.

## Colours and themes

`game.css` has three themes: Light (`:root`), Dark and High contrast (`[data-theme="dark"]` and `[data-theme="contrast"]`). `app/static/js/theme.js` sets `data-theme`. **Never write a fixed colour in a rule:** use a token, or add a new one to `:root` and give it a value in both other themes. Check new text colours for 4.5:1 contrast in every theme. To see a theme quickly, pick it in the Theme list in the app bar; it's kept in `localStorage` as `frontdesk:theme`.

## Tests

- `pytest` runs everything: about 370 tests, which take 4–16 minutes (the Edge tests and the load test are the slow ones). For quick work, run one file: `pytest tests/test_engine_scoring.py -q`.
- **How the browser tests work:**
  - `tests/conftest.py` serves the repo with a tiny static server for the engine tests, which use `tests/engine_page/` and the `js` fixture.
  - It also runs the real Flask app (`live_app` / `live_server`) with its own temporary database, an admin password (`admin_password` fixture), and the 15-second "too fast" check turned off.
- **Only one Playwright per process.** Use the session fixtures `playwright_session` and `browser`; starting another `sync_playwright()` fails with "Sync API inside the asyncio loop".
- **The rate limiter's memory is shared** between apps in one process. API tests call `limiter.reset()` after `create_app()` (not before, or it fails).
- **Picking elements in Playwright:** use role names (`get_by_role("button", name=..., exact=True)`). Several buttons share words ("Save" and "Move SaveRecord up"; "Add Else" and "Add Else If"), and the Play buttons are named "Play Level 1: …".
- **The Form View animation** redraws just after a message closes, so use `expect(...)`, which waits, rather than reading values straight away.
- **`tests/test_browsers.py`** runs Level 1 in Microsoft Edge and Google Chrome when they're installed, and is skipped for any that aren't.
- **Engine-only checks are fastest in Node**, because the engine has no DOM: `import(pathToFileURL('app/static/js/engine/index.js'))`. Keep such scripts out of the repo.

## Checking JavaScript

There's no build step, so a syntax error only shows when a page loads. To check every file quickly (Node is on the dev machine, but the project must never need it):

```
Get-ChildItem app/static/js -Recurse -Filter *.js | ForEach-Object { Copy-Item $_.FullName "$env:TEMP\check.mjs"; node --check "$env:TEMP\check.mjs" }
```

Copy to `.mjs` first: Node can pass an ES module as `.js` without really checking it.

## Editing the scenario pack

`scenarios/cliffside.json` is the master copy. Change it with a Python JSON round-trip, so the formatting stays the same (indent 2, UTF-8, LF):

```python
import json
path = "scenarios/cliffside.json"
pack = json.load(open(path, encoding="utf-8"))
# ... change pack ...
with open(path, "w", encoding="utf-8", newline="\n") as f:
    json.dump(pack, f, indent=2, ensure_ascii=False)
    f.write("\n")
```

Then run `python manage.py check-packs` and `pytest tests/test_scenarios.py tests/test_engine_scoring.py tests/test_engine_questions.py`. Each level's model answer must still score 100.

## Running it locally

- See the README. `.claude/launch.json` (git-ignored) starts the app on port 5173 for Claude Code's preview pane, with a throwaway admin password set in its `env`.
- Python changes and pack changes need a server restart; JavaScript and CSS changes only need a page refresh.
- The form a student is building is kept in `sessionStorage` (`frontdesk:design:<level>`). After changing a level's starting design, use **Reset form** or a fresh tab to see it.

## Windows and PowerShell gotchas

- **PowerShell 5.1 mangles UTF-8.** `Get-Content`/`Set-Content` read and write the ANSI code page, which breaks characters such as ▶ and ✓. To edit files from the shell, use Python, or `[System.IO.File]::ReadAllText` and `WriteAllText` with `New-Object System.Text.UTF8Encoding $false`.
- **Double quotes inside a `git commit -m @'...'@` message** break PowerShell's argument passing. Leave them out of commit messages, or use `git commit -F file`.
- **`gh ... --jq '...'`** with quotes inside also gets mangled. Prefer `--json` and read the output.
- **Line endings:** `.gitattributes` makes the repo LF. The warnings about CRLF on Windows are harmless.
- **Background tabs** in the preview pane are throttled: dialogs, fetch timeouts and reloads can misbehave there. Test the game in a front tab or with Playwright.

## Docker

- The image builds and runs on this machine (Docker Desktop, Linux containers). A quick smoke test:
  1. Create a throwaway `frontdesk.env`.
  2. Run `docker compose -p frontdesk-smoke up -d --build` and wait for `healthy`.
  3. Create a room with `docker compose -p frontdesk-smoke exec -T frontdesk python manage.py create-room`.
  4. Hit `http://127.0.0.1:8085`.
  5. Afterwards, run `docker compose -p frontdesk-smoke down -v` and delete the env file.
- The real server refuses scores under 15 seconds, so browser scripts against a container must wait before starting a shift.
