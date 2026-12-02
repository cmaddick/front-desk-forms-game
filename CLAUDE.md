# CLAUDE.md — Front Desk forms game

You are building **Front Desk**, a self-hosted web game that teaches Microsoft Access form concepts (and subforms) to BTEC Level 3 IT students for Unit 2, Part B, Activity 6. The full brief is in `SPEC.md`. Read it in full before doing anything, and treat it as the source of truth. Background on the course is in `docs/`.

## Who you're working for

The teacher who owns this repo teaches the unit and will run the game in lessons. They know Python and Flask and may debug the server themselves. Ask them about anything in SPEC.md section 16 (open decisions) rather than guessing, and check with them before changing anything the spec fixes.

## How to work

- Build in the milestone order in SPEC.md section 15. Finish each milestone with a playable or testable build, run the tests, and summarise what changed.
- Show the teacher a playable build after milestones 2, 3 and 6 before moving on.
- Commit in small, clearly described steps. Don't push to `main` without the teacher's agreement once they start reviewing; use a branch per milestone.

## Rules that must never be broken

1. **Generic scenario only.** Use the default Cliffside Climbing Wall scenario (SPEC.md 3.2). Never use or mention TrailBlaze Bike Hire, Wagtail Lodge, Dissford Arts Centre, the caravan park past paper or the gym examples.
2. **Validation happens only in the input form's submit macro** (`cmdSubmit`, On Click, If / Else If with MessageBox and GoToControl). No control Validation Rule, Validation Text or Input Mask, and no table validation rules or Required. Form B style levels (4, 5, Bonus) have no validation and no save routine. See SPEC.md 3.4.
3. **Access naming:** tables `tbl`, forms `frm`, queries `qry`, reports `rpt`, CamelCase with no spaces or underscores (`tblMember`, `frmAddSession`). Controls are named after their fields; buttons use `cmd` (`cmdSubmit`); subform controls use `sub` (`subSessions`). This applies to Access objects shown in the game, not to the backend's own SQLite tables.
4. **Exact Access terminology** in every label and message (SPEC.md 3.3): Text Box, Combo Box, Property Sheet, Control Source, Data Entry, Link Master Fields, and so on.
5. **UK English** in all on-screen text.
6. **Privacy:** store only what SPEC.md section 8 lists. Nicknames are generated, never free text. No real names, emails, device identifiers or IP addresses in the database.
7. **No third-party CDNs, fonts or analytics.** Bundle every asset locally so school web filters don't break the game.

## Stack (SPEC.md section 9)

- Backend: Python 3 + Flask, built-in `sqlite3` with plain SQL in `app/db.py`, no ORM. Flask-Limiter, `jsonschema`. Gunicorn, one worker, `gthread`.
- Front end: plain HTML, CSS and JavaScript ES modules, no framework, no build step. This is the only JavaScript in the project.
- Live board: Server-Sent Events with polling fallback.
- Tests: pytest throughout, including the browser engine via Playwright for Python. Don't add Node.js tooling.
- Packaging: Docker + Compose behind nginx.

## Code style

- Keep the Python plain and readable: small functions, clear names, docstrings on routes, comments where something isn't obvious. Avoid clever abstractions.
- Never use `eval` (or `new Function`) for the Access expression interpreter.
- Flask debug mode must never be on in production.

## Useful commands

```
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt      # requirements.txt is what the server needs
python -m playwright install chromium
python manage.py init-db
flask --app app run --debug              # local only
pytest
python manage.py check-packs
docker compose up -d --build             # on the server; see README.md
```
