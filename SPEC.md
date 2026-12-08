# Forms minigame ("Front Desk") — build specification

> Written 2 December 2026 for a future agent to build from. A self-hosted web game, played on school PCs, that teaches Microsoft Access form concepts (and later subforms) for BTEC Level 3 IT Unit 2 Part B, Activity 6. It has a live class leaderboard that uses generated nicknames. Nothing has been built yet. The open decisions in section 16 must be settled with the teacher before deployment.
>
> Revised 2 December 2026 (teacher's review comments):
> 1. Validation is done **only** in the submit button macro of the input form (Form A). Control Validation Rule, Validation Text and Input Mask are not used anywhere, and Form B style forms (Levels 4, 5 and Bonus) have no validation at all, as in the exam. Levels 2 and 3 were reworked to match.
> 2. The backend is **Python with Flask**, because the teacher knows it and may help debug. All server code, tooling and tests stay in Python. Only the code that runs in the students' browsers is JavaScript, because browsers need it.
>
> **This file is the master copy of the spec** (decided 2 December 2026). Make all spec changes here. The teacher's Claude Project only holds a pointer to this repo.

## 0. How to use this spec (for the building agent)

- Read the whole spec before starting. Build in the milestone order in section 15, and get a working, playable build at the end of each milestone.
- The game must be **generic**. Do not use or refer to any scenario from the existing lesson packs: TrailBlaze Bike Hire, Wagtail Lodge, Dissford Arts Centre, the caravan park past paper or the gym examples. Use the default scenario in section 3, which is new.
- Use the correct Access terms throughout (section 3.3). Students move from this game straight into real Access, so every label, property name and tab should match what they will see there.
- Follow section 3.4 exactly on where validation happens. It matches how the exam works.
- The teacher may debug the server themselves, so keep the Python code plain and readable: small functions, clear names, comments where something isn't obvious, and no clever frameworks on top of Flask.
- Where this spec says "teacher", it means the owner of this repo. Ask them about anything in section 16 rather than guessing.
- UK English in all on-screen text.

## 1. Purpose and learning goals

Students learn why form design choices matter by watching their own form handle a stream of messy data. They aren't just told the rules. By the end of the game a student should be able to:

1. Choose the right control for a field (Text Box, Combo Box, Option Group, Check Box) and explain how directed input reduces errors.
2. Set Default Value, Enabled and Locked so the form is quicker and safer to use.
3. Validate an input form's data in its submit button macro: check each field, show an error that says how to fix it, and move to the control. Bad data must be blocked and good data must not be.
4. Name controls and buttons properly and explain why a macro relies on those names.
5. Finish the submit macro pattern: when everything is valid, save, confirm and clear the form.
6. Link a subform to a main form using Link Master Fields and Link Child Fields, and explain the one-to-many relationship behind it.
7. Show totals for the main form's record with DCount and DSum.
8. Recognise the bound-form limitation (closing the form part-way through still saves a record) as something to test for and evaluate.

Spec links: C1 user interface (navigation, data-entry forms), applying data validation rules; B2 user interface design (data entry, directed input, calculated fields). Textbook: User interface design (data entry: validation, directed input); Creating forms; User interface: navigation buttons and subforms. See `docs/course-context.md`.

## 2. Audience and constraints

- BTEC Level 3 students aged 16–18. About 30 per class, possibly with more than one class playing at once.
- School Windows PCs running Edge or Chrome. Mouse and keyboard; no touch layout needed. Design for 1920×1080, and keep it usable down to 1366×768.
- No installs and no student logins. Players join with a room code and a generated nickname.
- School web filtering: everything is served from one subdomain on the teacher's server, with no third-party CDNs, fonts or analytics. Bundle every asset locally.
- One session runs inside a lesson, so a full playthrough of Levels 1–5 should take about 45–60 minutes. Each level should take 8–12 minutes.

## 3. Scenario and content rules

### 3.1 Scenario packs

All scenario content lives in data files (JSON), not in game code, so the teacher can add a new scenario later without code changes. A pack defines:

- business name and a one-paragraph brief
- tables, fields (name, data type, sample values) and relationships
- the target form for each level, and which fields it needs
- the customer queue for each level (section 4.3)
- the expected best answers, used for scoring and the debrief

Ship the default pack and a JSON schema for it. The server checks every pack against the schema when it starts, and a broken pack shows a clear error and never crashes the game.

### 3.2 Default scenario: Cliffside Climbing Wall (fictional)

An indoor climbing centre. Members book climbing sessions, and some hire shoes. All names, numbers and places are fictional.

| Table | Fields |
|---|---|
| tblMembershipType | MembershipTypeID, TypeName, MonthlyFee |
| tblMember | MemberID, FirstName, Surname, DateOfBirth, Mobile, MembershipTypeID, Inducted |
| tblSession | SessionID, MemberID, SessionDate, Hours, ShoesHired, Paid |

Relationships: tblMembershipType 1-to-many tblMember (MembershipTypeID); tblMember 1-to-many tblSession (MemberID).

Membership types: Adult, Junior, Student, Family, Off-Peak. Generate around 25 members and 80 sessions of sample data.

Rules the submit macro checks in Levels 2 and 3: MemberID, SessionDate and Hours must be present, Hours must be between 1 and 4, and SessionDate can't be after today.

### 3.3 Naming and terminology (must match the teacher's conventions)

- Access objects in the game use these prefixes: tables `tbl`, forms `frm`, queries `qry`, reports `rpt`. Use CamelCase with no spaces or underscores, such as `tblMember` and `frmAddSession`. Keep this one format everywhere.
- Controls are named after their fields (`SessionDate`, `MemberID`). Buttons get descriptive `cmd` names (`cmdSubmit`, `cmdClose`). A subform control uses `sub` (`subSessions`). This matches how the teacher's lessons name things.
- Use the exact Access terms: Text Box, Combo Box, Option Group, Check Box, Command Button, Label, Property Sheet (tabs Format, Data, Event, Other, All), Record Source, Control Source, Row Source, Data Entry, Default Value, Enabled, Locked, Tab Stop, Tab Order, On Click, Link Master Fields, Link Child Fields, Design View, Form View, Macro Builder, and the macro actions MessageBox, GoToControl, SaveRecord and GoToRecord.
- The prefix rules apply to Access objects inside the game. The backend's own database (section 9) is ordinary application code and can use normal snake_case names, as Python code does.

### 3.4 Where validation happens (and what the forms don't teach)

Match the exam and the teacher's lessons:

- **Input forms (Form A style, Levels 1–3)** are bound forms with Data Entry = Yes. All validation is done in the submit button's macro (`cmdSubmit`, On Click), using If / Else If conditions with MessageBox and GoToControl.
- **No other validation.** Do not use or teach control Validation Rule, Validation Text or Input Mask, or table-level validation rules or Required. Students never change table design. The Property Sheet can still show those properties greyed out, like any other property a level doesn't use, so the layout looks real, but they can't be set.
- **Form B style forms (Levels 4, 5 and Bonus)** have no validation and no save routine. They show values, take inputs and work things out, as in the exam's Form B.
- The bound-form limitation (closing part-way saves the record) appears as an event in the shift and is flagged in the debrief as something to test and evaluate. The game does not offer a fix for it.

## 4. Game design

### 4.1 Core loop (every level)

1. **Brief:** a short scene from the business ("The front desk keeps typing rubbish into the system...") and the level's goal.
2. **Build phase (Design View):** the student sets up the form in an Access-style Design View.
3. **Shift phase (Form View):** a simulated new member of staff, "the temp", enters a queue of customer requests into the student's form, typing exactly what each customer says and clicking Submit. The student watches. Their form design decides what gets through.
4. **Debrief:** the score breakdown, the records that ended up in the table (bad ones highlighted), the good records that were wrongly rejected, and a one-line explanation for each mistake. The student can then rebuild and replay, or move on.

Having the temp type means students can't get a good score by typing carefully themselves. The form has to do the work.

### 4.2 Design View interface

Make it look and behave like Access:

- a ribbon strip with the Controls group (Text Box, Combo Box, Option Group, Check Box, Command Button, Label, Subform/Subreport)
- an Add Existing Fields list
- the form canvas with Form Header, Detail and Form Footer sections; controls can be dragged, resized and aligned to a grid, one at a time or several at once (Shift+click or Ctrl+click, a selection box dragged on the canvas, or Ctrl+A)
- a Property Sheet with the Format, Data, Event, Other and All tabs, showing only the properties the current level needs (the others shown greyed out so the layout still looks real)
- a simplified Macro Builder, opened from the On Click property of a Command Button through Choose Builder, with If, Else If and Else blocks and the actions MessageBox, GoToControl, SaveRecord and GoToRecord
- a Form View toggle to preview the form

Wizards such as the Combo Box Wizard and Command Button Wizard can be simplified into short guided dialogs, but they should use the same steps and wording as Access.

### 4.3 Customer queue

Each input-form level has a queue of 10–15 customer requests, defined in the scenario pack. Each request has:

- what the customer says (shown in a speech bubble)
- what the temp types, field by field (often messy)
- the correct record, or "should be rejected"
- a tag for the kind of data: normal, erroneous or extreme (this reuses the testing language from Activity 7)

Every queue mixes good requests with bad ones, including edge cases (for example Hours = 4 is valid; Hours = 5 is not). Over-strict macros must lose marks, not just loose ones.

Randomise the order and pick from a larger pool so that neighbours' screens don't give away answers, but every student meets each tagged case at least once.

### 4.4 Levels

| Level | Form | Concept | What the student does |
|---|---|---|---|
| 1. Pick the control | frmAddMember (input form) | Directed input | Choose a control for each field. Combo Box for MembershipTypeID (showing TypeName, storing the ID), Check Box for Inducted, Text Box for names. Free-text membership types let "adult", "Adlt" and "ADULT" into the table. The submit macro is provided and only saves and clears, so control choice is the only thing that protects the data. The student also gives the form a title in the Form Header and rewords the Labels that Access captions with field names (DateOfBirth to Date of birth). |
| 2. Check it in the macro | frmAddSession (input form) | Validation in the submit macro, defaults | Controls are already named. Set Default Value `=Date()` for SessionDate and SessionID Enabled = No, Locked = Yes. Then build the checks in `cmdSubmit`'s macro: If / Else If conditions such as `IsNull([MemberID])`, `IsNull([Hours]) Or [Hours]<1 Or [Hours]>4` and `[SessionDate]>Date()`, each with a MessageBox (chosen from options; the best say how to fix the problem) and GoToControl. The Else branch (save and clear) is provided. |
| 3. Name it, save it, clear it | frmAddSession (input form) | Naming, Data Entry, completing the macro | The form starts as a wizard would leave it, with controls named `Text12` and so on and Data Entry = No. Rename the controls, set Data Entry = Yes, name the button `cmdSubmit`, rebuild the checks and finish the Else branch: SaveRecord, a success MessageBox, GoToRecord New. Mark the required fields (the ones the macro tests with IsNull) with an asterisk in their Labels, and resize the controls the wizard left full width. A macro that names a control that doesn't exist fails during the shift. Includes the "customer walks off part-way" event. |
| 4. Link it | frmMemberSessions (Form B style) | Subforms | No validation on this form. Add a Subform/Subreport control (`subSessions`) based on tblSession, then set Link Master Fields and Link Child Fields. A live preview steps through members: with a wrong or missing link every session shows for every member; with the right link the subform matches the member. Instead of a temp, the "shift" here is a set of customer questions ("How many sessions have I booked?") the form has to answer. |
| 5. Totals on the main form | frmMemberSessions (Form B style) | Calculated controls, D functions | No validation on this form. Add calculated controls on the main form: number of sessions with DCount and total hours with DSum, using criteria built from the main form's MemberID. Students build each function from parts (function, field, domain, criteria) with drop-downs. A stretch mode lets them type the whole expression. Then set Enabled = No on both calculated controls. |
| Bonus. Navigation | frmMemberSessions (Form B style) | Navigation buttons | Command Button Wizard, Record Navigation category: Go To Next Record, Go To Previous Record, plus a Close Form button. |

A later milestone (not first release) can add a separate **Break It** mode. Students get a finished input form and score points for each way they find to break it, sorted into normal, erroneous and extreme data.

### 4.5 Expressions the game must understand

The game runs in the browser, so this part is JavaScript. Write a small, safe interpreter for the Access expression subset the levels use. Don't use `eval`.

- **Macro conditions (If / Else If):** `IsNull([Control])`, `=`, `<>`, `<`, `<=`, `>`, `>=`, `And`, `Or`, `Not`, `Date()`, numbers, `"text"` and `#dd/mm/yyyy#` date literals, and control references in square brackets.
- **Default Value:** literals and `=Date()`.
- **D functions:** `DCount`, `DSum` (and recognise `DLookup`, `DMax`, `DMin`, `DAvg` for later levels), in the shape `=DFunction("field","domain","criteria")`, with criteria joined to a form value using `&`, as in `"MemberID=" & [MemberID]`.

Error messages must be friendly and point to the problem, for example "Access can't find the control `Hour`. Check the name in the Property Sheet."

### 4.6 Scoring

For each level:

- **Data quality (up to 70 points):** for input-form levels, points for each bad record blocked and each good record saved. Deduct for bad records let in and for good records wrongly rejected. For Form B levels, points for each customer question the form answers correctly.
- **Design (up to 30 points):** level-specific checks, such as sensible control choices, every control named, error messages that explain how to fix the problem (chosen from given options, not free text), the macro moving to the right control, and correct Tab Order.
- **Time:** used only to break ties. Speed must never outweigh accuracy.

Once a level scores full marks (100), its form is locked: the student can still look at it, use Form View and run more shifts, but can't change it.

Each level's score is the student's best attempt by default. The teacher can switch a room to "first attempt only" (section 7). The overall score is the sum of the level scores.

These points are the game's own score, used for the leaderboard ranking. They separate players more finely than the exam's 0–14 scale would. Alongside them, the game shows an exam-style estimate (section 4.7).

### 4.7 Exam-style estimate (Activity 6)

Added 7 December 2026 (issue #5), using the Unit 2 marking bands and the examiners' marking guidance from past papers (January 2020, January 2022 and May 2023). The teacher holds these documents; they are not copied into the repo, and every descriptor in the game is in our own words.

In the exam, Activity 6 (Interface and functionality) is marked out of 14 in bands: Band 0 = 0, Band 1 = 1–4, Band 2 = 5–7, Band 3 = 8–10, Band 4 = 11–14. Examiners judge the whole solution on a best-fit basis, guided by four traits:

1. **Interface:** titles, clear labels, sensible widths, input aids (Combo Boxes, defaults), ID and calculated fields disabled, consistent naming and house style, Tab Order.
2. **Criteria and calculations:** the second form shows the right related records and calculated values.
3. **Validation and automation:** opens at a new record; presence and range checks in the macro (not in table or control properties); suitable error messages; saves, confirms and clears. Lookups (Combo Boxes) are accepted as validation for foreign keys.
4. **Functionality:** awarded from how well the rest works, so in the game it is the overall mark itself.

How the game estimates it:

- **Tagging:** in the scenario pack, each design check and each level's `queue` or `questions` has a `trait` (1, 2 or 3): the trait it gives evidence for. The teacher can change the tags without code. A level can show 100 points of evidence in all, split across the traits.
- **Positive marking:** the evidence counts only what the student's form shows. Unlike the points score, a wrong outcome loses nothing; it just isn't credited.
- **Per trait:** the evidence shown on the levels in scope, divided by the most those levels could show. Levels not played count as nothing shown, as missing work does in the exam. A trait the levels in scope can't show at all is left out.
- **Mark and band:** the mark out of 14 is 14 × the average of the trait shares, rounded (halves up), with at least 1 for anything shown. The band follows from the mark. Each trait also gets its own band from its share, the same way.
- **Scope:** in a room, the room's open levels and each player's counted score per level (best or first attempt). When practising, every playable level and the best result in that browser tab.
- **Where it shows:** the debrief (each trait the level gives evidence for, its band, what's still to show, and the overall estimate); the level list; the Overall tab of the leaderboard (the estimate and band next to the points, without changing the ranking); the teacher dashboard's player list; and the CSV export.
- It is always labelled an estimate.
- **Trait 1 checks (issue #17, agreed with the teacher 7 December 2026):**
  - Level 1: a **form title**, which is a Label in the Form Header whose Caption isn't empty, the form's name or the Label's own name (the starting design has no title). And **clear labels**: the Labels of the multi-word fields the pack lists (FirstName, DateOfBirth, MembershipTypeID) must say more than the raw field name, ignoring a trailing colon.
  - Level 3: **required fields marked**: every control the submit macro tests with IsNull has an asterisk (*) in its Label's Caption. A "* required" note is praised in the debrief ("Nice touch") but earns no points. And **sensible widths**: the starting design has the Form Wizard's full-width SessionID and Hours, and the pack gives each field a width range.
  - Level 5: **Enabled = No** on both calculated controls.
  - House style (fonts and colours) isn't checked: it would need new Property Sheet properties and drawing support, so it's left for a later issue.

The same sums run in the browser (`app/static/js/engine/examMarks.js`) and on the server (`app/exam_marks.py`), and a test checks they agree.

## 5. Nicknames

- Generated as adjective + animal ("Swift Kestrel", "Calm Otter"). Students pick from three options and can reroll as often as they like. Free-text names are not allowed.
- Write the word lists by hand and check them: no words that could be rude, unkind or combine into something offensive. About 60 adjectives and 60 animals.
- Names are unique within a room; the server rerolls if there is a clash.
- The teacher can rename or remove any player from the dashboard.

## 6. Live leaderboard

- One board per room, with an Overall tab and a tab for each level.
- Shows rank, nickname and score, and updates live (section 9.1). The Overall tab also shows each player's exam-style estimate out of 14 and its band (section 4.7); it never changes the ranking.
- Students see the board on their own screen with their own row highlighted. The teacher shows it full screen on the projector.
- When the teacher freezes a room, scores stop being accepted and the board shows "Final results".
- If the server can't be reached, the game still works offline: students see their own score, the board shows "Leaderboard offline", and the game retries submissions quietly in the background.

## 7. Teacher dashboard

Behind a single admin password. The teacher can:

- create a room (gets a short code such as `CK-4821`), choose which levels are open, and choose best attempt or first attempt only
- see the live board full screen
- freeze, reopen, clear or close a room
- rename or remove a player and delete a single score
- export a room's results as CSV (nickname, level, score, time and the points shown for each exam trait, plus an overall row per player with their total points and Activity 6 estimate and band). Students can download their own rows (below); nothing else is stored to export.
- see each player's Activity 6 estimate and band in the player list (section 4.7)
- see a summary of the most common mistakes in the room (for example, "18 of 27 let Hours = 5 through"), which helps with the review at the end of the lesson

Rooms close on their own after 24 hours.

**Students' own results.** A student in a room can download their own results as CSV with a "Download my results (CSV)" button on the debrief and leaderboard screens. It holds only that player's rows: every attempt, with the columns level, attempt, score, time_seconds, counted and submitted_at. `counted` says which attempt the board uses, following the room's attempt mode at the time of the download. The file is named `frontdesk-<room code>-<nickname>.csv`, using the player's current nickname. Mistakes aren't included: the server only keeps room-wide counts, with no link to a player. The download works while the room is open or frozen; closed or expired rooms and removed nicknames are refused. There's no button when practising, and the token only lasts as long as the browser tab. Before downloading, the button tries to send any scores still waiting in the offline queue; if some still haven't reached the server, it says "Some scores haven't reached the server yet, so they aren't in this file."

## 8. Privacy and security

- **Data stored:** room code, nickname, level, score (with the points shown for each exam trait, section 4.7), time taken, attempt number and timestamps. No real names, emails or device identifiers.
- Don't store IP addresses in the database. Keep them out of application logs, or keep them for at most 7 days for rate limiting and abuse handling.
- **Admin:** a single password hash (made with Werkzeug's `generate_password_hash`) set through an environment variable. Use Flask's signed session cookie with Secure, HttpOnly and SameSite set. Rate-limit login attempts.
- **Input checks on the server:** check every request (types, ranges, room exists and is open, nickname belongs to the room).
- **Plausibility checks:** reject scores above the level maximum and completion times faster than the level could be played. Limit each player to a sensible number of submissions per minute (Flask-Limiter).
- **HTTP:** HTTPS only, strict Content Security Policy (no inline scripts, same-origin only), no CORS beyond the app's own origin. Flask's debug mode must never be on in production.
- Write a short privacy note on the join screen in plain language ("We only store your nickname and scores for this lesson").

## 9. Architecture and tech stack

### 9.1 Stack

- **Backend:** Python 3 (current supported release) with Flask. Use Python's built-in `sqlite3` module for the database, with plain SQL in one small module, and no ORM, so the queries are easy to read and debug. Use Flask-Limiter for rate limiting and `jsonschema` to check scenario packs.
- **Serving:** Gunicorn running **one worker with threads** (`gthread`, around 100 threads). One worker keeps everything in a single process. Enough threads are needed because each open leaderboard holds a connection.
- **Front end:** plain HTML, CSS and JavaScript as ES modules, with no build step and no framework, served by Flask as static files. This is the only JavaScript in the project.
- **Live updates:** Server-Sent Events from a Flask streaming response. The stream checks the database for changes every 1–2 seconds and sends the board when it changes. The client falls back to polling every 5 seconds if the event stream fails or is blocked.
- **Packaging:** a single Docker image (official Python slim base) and a `docker-compose.yml`. Store the SQLite file in a mounted volume. Pin package versions in `requirements.txt`.
- **In front:** nginx as a reverse proxy, with HTTPS from Let's Encrypt, on its own subdomain. Turn off proxy buffering and lengthen the read timeout for the event stream path.

### 9.2 Repository layout

```
front-desk-forms-game/
  app/                 Flask application (Python)
    __init__.py        create_app(), config from environment variables
    routes_game.py     join, nicknames, score submission, board, stream
    routes_admin.py    login, rooms, moderation, CSV export
    db.py              all SQL in one place
    nicknames.py       word lists and generator
    scenarios.py       loads and checks scenario packs
    templates/         game, leaderboard and dashboard pages
    static/
      js/engine/       expression interpreter, macro runner, D functions, scoring
      js/ui/           Design View, Property Sheet, Macro Builder, Form View, debrief
      css/
      fonts/
  scenarios/           default pack (cliffside.json) and schema.json
  tests/               pytest tests and Playwright for Python browser tests
  deploy/              nginx example config, backup script
  docs/                course context for the building agent
  manage.py            small command-line helper: create the database, make a password hash
  requirements.txt
  Dockerfile
  docker-compose.yml
  CLAUDE.md            standing instructions for Claude Code
  SPEC.md              this file
  README.md            setup, deployment, debugging tips, adding a scenario pack
```

### 9.3 Backend database (SQLite)

- `rooms`: id, code, created_at, expires_at, status (open, frozen, closed), attempt_mode, open_levels
- `players`: id, room_id, nickname, created_at, removed
- `scores`: id, player_id, level, score, time_ms, attempt, created_at, trait1, trait2, trait3 (points shown for each exam trait; added in 1.3, and an older database gets them at start-up)
- `mistakes`: room_id, level, mistake_key, count (for the dashboard summary)

Turn on WAL mode so reads from the leaderboard streams don't block score writes.

### 9.4 API

| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/rooms/<code>/join` | Student | Join with a chosen nickname; returns a player token |
| `GET /api/nicknames` | Student | Three nickname suggestions |
| `POST /api/scores` | Student | Submit a level result (token, level, score, time, mistake keys, points shown for each exam trait) |
| `POST /api/me` | Student | The player's current nickname and whether they've been removed (token in the body) |
| `POST /api/me/export.csv` | Student | Download the player's own results as CSV (token in the body; open or frozen rooms only) |
| `GET /api/rooms/<code>/board` | Anyone with the code | Current board |
| `GET /api/rooms/<code>/stream` | Anyone with the code | Event stream of board updates |
| `POST /api/admin/login` | Teacher | Log in |
| `POST /api/admin/rooms` | Teacher | Create a room |
| `PATCH /api/admin/rooms/<code>` | Teacher | Freeze, reopen, close, change settings |
| `DELETE /api/admin/players/<id>`, `DELETE /api/admin/scores/<id>` | Teacher | Moderation |
| `GET /api/admin/rooms/<code>/export.csv` | Teacher | CSV export |

The player token is a random value (Python's `secrets` module) kept in the browser's session storage, so a refresh doesn't lose the player. Nothing is stored that identifies the student.

## 10. Accessibility and presentation

- Clear sans-serif fonts at a readable size (at least 16px for body text), bundled locally.
- Colour contrast at WCAG AA level, and colour never the only way of showing something (bad records get an icon and a label as well as red).
- Every control works with the keyboard, including Tab Order in Design View.
- Respect the reduced-motion setting.
- The visual style should feel like a calm, modern Access look rather than a cartoon game. Short animations for the temp typing and for records arriving in the table are fine.

## 11. Deployment

- Set by environment variables: `ADMIN_PASSWORD_HASH`, `SECRET_KEY` (Flask's session key), `PUBLIC_ORIGIN`, `DATA_DIR`, `LOG_RETENTION_DAYS`.
- The README gives step-by-step instructions: DNS record for the subdomain, nginx server block, Let's Encrypt certificate, `docker compose up -d`, making the password hash with `python manage.py hash-password`, updating, and restoring from backup.
- The README also has a short debugging section: running the app locally with `flask --app app run --debug` (local only), where the logs are, viewing them with `docker compose logs`, opening the database with the `sqlite3` command, and running the tests.
- Include a daily backup script for the SQLite file, using SQLite's own backup command, keeping 14 days.
- If the server already runs other services, keep this app separate: its own container, its own data volume, its own nginx server block and subdomain, no shared credentials and no shared Docker network.
- Health check endpoint `GET /healthz` for Docker.

## 12. Testing

All tests run with pytest, so the teacher only needs Python to run them.

- **Engine unit tests:** run the browser JavaScript engine inside a headless browser using Playwright for Python, through a small test page. Cover the expression interpreter (every operator in section 4.5, including bad syntax), the macro runner (If / Else If / Else order, MessageBox, GoToControl, SaveRecord, GoToRecord New, missing control names), D functions and scoring. Each level's model answer must score full marks, and known wrong answers must lose the expected marks.
- **Backend tests:** pytest with Flask's test client, covering every API route, room states, moderation, rate limits and plausibility checks.
- **Rule check:** no level lets a student set Validation Rule, Validation Text or Input Mask, and Levels 4, 5 and Bonus have no validation.
- **Scenario pack tests:** the default pack passes the schema, and every queue item has a correct expected result.
- **End-to-end tests** (Playwright for Python): join a room, play Level 1, see the score on the board; teacher freezes the room and further scores are rejected; the game keeps working when the server is stopped.
- **Load test:** 60 simulated players across two rooms submitting scores, with board updates arriving within 2 seconds.
- **Browser check:** current Edge and Chrome on Windows at 1920×1080 and 1366×768.

## 13. Acceptance criteria (first release)

- Levels 1–5 are playable from start to finish with the default scenario, and each level's model answer gets full marks.
- Validation only ever happens in the input form's submit macro (section 3.4).
- No mention anywhere in the game of TrailBlaze, Wagtail Lodge, Dissford, the caravan park or the gym examples.
- Every Access term and Property Sheet label matches section 3.3.
- 30 players can play in one room with the board updating live, and the game still works when the board is offline.
- The teacher can create, freeze, moderate and export a room.
- Only the data in section 8 is stored.
- The server is Python and Flask throughout, and all tests run with pytest.
- The app deploys from the README on a clean Linux server with Docker.

## 14. Out of scope (first release)

Student accounts, saving progress between lessons, more than one teacher account, mobile or touch layouts, real Access file import or export, the Break It mode, editing scenario packs inside the app, and any validation outside the submit macro.

## 15. Milestones

1. **Engine:** expression interpreter, macro runner, D functions and scoring, with tests run through pytest and Playwright. No UI yet.
2. **Level 1 playable offline:** Design View, Property Sheet, Form View, the temp's shift and the debrief.
3. **Flask backend and leaderboard:** rooms, nicknames, score submission, live board, offline fallback.
4. **Teacher dashboard:** login, room controls, moderation, export, mistake summary.
5. **Levels 2 and 3:** the Macro Builder, macro validation, defaults, naming and Data Entry.
6. **Levels 4 and 5:** subform linking and the D function builder. Bonus navigation level if time allows.
7. **Deployment pack:** Dockerfile, Compose, nginx example, backup script, README with debugging section. Then the full test pass in section 12.

Show the teacher a playable build after milestones 2, 3 and 6.

## 16. Open decisions (ask the teacher before deploying)

1. Which server will host it: the existing VPS or a separate one?
2. Which domain and subdomain (for example `games.example.co.uk`)?
3. Is Docker already installed on that server, and is nginx already the reverse proxy there?
4. Has school IT been asked to allow the subdomain through the web filter? Test it from a student account before the first lesson.
5. Has the school's data protection lead been told, even though only nicknames and scores are stored?
6. Default attempt mode for new rooms: best attempt or first attempt only?
7. Should the Bonus navigation level be included in the first release?

## References

- `docs/course-context.md` in this repo: summary of the unit specification (learning aims B2, C1, C2, D2, D3), the textbook sections on user interface design, creating forms, navigation buttons and subforms, and the teacher's form-building conventions.
- The full unit specification, textbook and lesson packs are in the teacher's Claude Project and are not copied here. Ask the teacher if more detail is needed.
- No web sources were used for this spec.
