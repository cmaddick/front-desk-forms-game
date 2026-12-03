# CLAUDE.md — Front Desk forms game

**Front Desk** is a self-hosted web game that teaches Microsoft Access form concepts (and subforms) to BTEC Level 3 IT students for Unit 2, Part B, Activity 6. The first release is built: Levels 1–5, rooms and a live leaderboard, the teacher dashboard, and the Docker deployment.

Read these before changing anything:

| File | What it's for |
|---|---|
| `SPEC.md` | The master spec and the source of truth. Make spec changes there. Section 16 lists decisions only the teacher can make. |
| `docs/decisions.md` | Decisions made while building, and why. Check it before "fixing" something that looks odd: it may be deliberate. |
| `docs/development.md` | How to work on this repo: layout, tests, tools, and gotchas found the hard way (Windows, PowerShell, Playwright). |
| `docs/engine.md` | The game engine and the data formats (form designs, macros, queues, questions, scoring). |
| `CONTRIBUTING.md` | The short version of the workflow: issues, branches, pull requests, changelog, releases. |
| `docs/releasing.md` | Branches, versions and how to make a release. |
| `docs/course-context.md` | The course, the exam and the teacher's conventions. |
| `README.md` | Running it, deploying it, debugging it (written for the teacher). |
| `CHANGELOG.md` | What changed in each release. |

## Who you're working for

The teacher who owns this repo teaches the unit and runs the game in lessons. They know Python and Flask and may debug the server themselves, so keep server code plain. Ask them about anything in SPEC.md section 16 rather than guessing, and check with them before changing anything the spec fixes. Record any new decision in `docs/decisions.md`.

## Branches and releases (see docs/releasing.md)

- `main` is the development (nightly) branch. New work goes on a feature branch and reaches `main` by pull request.
- `release` is the production version: what runs on the school server. Only update it from `main` when the teacher asks for a release.
- Merging into `release` publishes a release automatically: the **Release** GitHub Actions workflow tags it (`v1.2.0`) and writes the notes from the CHANGELOG entry and the issues fixed. So every merge into `release` must come with a version bump.
- Never push to `release`, tag, publish a release, or merge a pull request unless the teacher asks. Don't force-push shared branches.
- Bump the version in `app/__init__.py` (`__version__`) and add a `CHANGELOG.md` entry as part of each release. While working, add notes under `## [Unreleased]` in CHANGELOG.md.
- Put `Fixes #N` in a pull request's description when it fixes an issue, so the issue closes and shows up in the release notes.

## Rules that must never be broken

1. **Generic scenario only.** Use the default Cliffside Climbing Wall scenario (SPEC.md 3.2). Never use or mention TrailBlaze Bike Hire, Wagtail Lodge, Dissford Arts Centre, the caravan park past paper or the gym examples. `tests/test_rules.py` checks this.
2. **Validation happens only in the input form's submit macro** (`cmdSubmit`, On Click, If / Else If with MessageBox and GoToControl). No control Validation Rule, Validation Text or Input Mask, and no table validation rules or Required. Form B style levels (4, 5, Bonus) have no validation and no save routine. See SPEC.md 3.4. The pack schema enforces this.
3. **Access naming:** tables `tbl`, forms `frm`, queries `qry`, reports `rpt`, CamelCase with no spaces or underscores (`tblMember`, `frmAddSession`). Controls are named after their fields; buttons use `cmd` (`cmdSubmit`); subform controls use `sub` (`subSessions`). This applies to Access objects shown in the game, not to the backend's own SQLite tables.
4. **Exact Access terminology** in every label and message (SPEC.md 3.3): Text Box, Combo Box, Property Sheet, Control Source, Data Entry, Link Master Fields, and so on.
5. **UK English** in all on-screen text.
6. **Privacy:** store only what SPEC.md section 8 lists. Nicknames are generated, never free text. No real names, emails, device identifiers or IP addresses in the database or the logs. `tests/test_deploy.py` checks the database columns.
7. **No third-party CDNs, fonts or analytics.** Everything is served from the app itself so school web filters don't break the game.
8. **Never use `eval` or `new Function`** in the JavaScript. Flask debug mode is never on in production.

## Stack

- **Backend:** Python 3 + Flask, built-in `sqlite3` with plain SQL in `app/db.py` (no ORM), Flask-Limiter, `jsonschema`. Gunicorn with one `gthread` worker in production.
- **Front end:** plain HTML, CSS and JavaScript ES modules with no framework and no build step. The engine (`app/static/js/engine/`) has no DOM code, so it runs in Node and in the browser alike.
- **Live board:** Server-Sent Events with polling fallback.
- **Tests:** pytest throughout, with Playwright for Python for everything in the browser. Don't add Node.js tooling to the project: `node --check` is fine as a quick local syntax check, but nothing may depend on it.
- **Packaging:** Docker + Compose behind nginx.

## How to work

- Start with `docs/development.md`. Run `pytest` before and after changes; the full suite takes a few minutes, so run long runs in the background.
- Commit in small, clearly described steps on a feature branch, and open a pull request into `main` when the work is ready.
- Keep the Python plain and readable: small functions, clear names, docstrings on routes, comments where something isn't obvious. Avoid clever abstractions.
- Scenario content lives in `scenarios/cliffside.json`, which is the master copy. Edit it with a JSON round-trip (see docs/development.md) and run `python manage.py check-packs`.
- After changing the game's screens, check them in a real browser at 1366×768 and 1920×1080, as well as with the tests.

## Useful commands

On Windows (this repo's usual machine), in PowerShell:

```
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt      # requirements.txt is what the server needs
python -m playwright install chromium
python manage.py init-db
flask --app app run --debug              # local only; dashboard at /admin needs ADMIN_PASSWORD_HASH
pytest                                   # or: pytest tests/test_engine_scoring.py -q
python manage.py check-packs
python manage.py create-room --levels level1
docker compose up -d --build             # on the server; see README.md
```
