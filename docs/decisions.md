# Decisions made while building

Choices made during the build of the first release (milestones 1–7, December 2026), with the reasons. Some were confirmed by the teacher; the rest were flagged to them in the milestone summaries and haven't been changed since. Before "fixing" something on this list, check with the teacher. Add new decisions here, newest at the bottom of each section.

## Still open (SPEC.md section 16)

These need the teacher, not code:

1. Which server hosts it.
2. The subdomain.
3. Whether Docker and nginx are already on that server.
4. School IT allowing the subdomain through the web filter, tested from a student account.
5. Telling the school's data protection lead.
6. The default attempt mode. It is `best` for now and can be changed with `DEFAULT_ATTEMPT_MODE`.
7. Whether the Bonus navigation level goes in. It isn't built yet; the teacher chose to skip it for the first release.

## Confirmed by the teacher

- **Level 1 starts with an empty Detail section** (only the title and the provided Add member button), with a "Fields to place" checklist. The original start, with every field already a Text Box, confused learners. The checklist reports what's on the form without saying whether it's right.
- **Branches:** `main` is development (nightly); `release` is production, with tags and GitHub releases. See `docs/releasing.md`.
- **Releases publish themselves** when something is merged into `release`: a GitHub Actions workflow tags the version from `__version__` and writes the notes from the CHANGELOG entry plus the issues closed by the merged pull requests, grouped by their `bug` / `enhancement` labels. A merge without a version bump fails the workflow rather than releasing over an old tag.
- **The tests run on GitHub before every release**, and on pull requests into `main` and `release` (`.github/workflows/tests.yml`). The Release workflow calls the same workflow first and publishes nothing if a test fails. It runs on Linux with Playwright's Chromium plus the Google Chrome and Microsoft Edge that GitHub's runners come with, so nothing is skipped.
- **The server's nginx example** uses `listen 443 ssl http2;`, not `http2 on;`: the school VPS runs Ubuntu 22.04 with nginx 1.18.
- **Dark mode and high contrast** (issue #8). A Theme list in the app bar of the game, the board and the dashboard offers Light, Dark, High contrast and Match my computer.
  - **Light is the default**, even on a computer set to dark, so a classroom's screens look the same for demos. Match my computer follows `prefers-color-scheme`, and `prefers-contrast: more` picks High contrast.
  - **The choice is kept in `localStorage`** (`frontdesk:theme`), so it lasts between lessons. It identifies nobody and never reaches the server, so it isn't data under SPEC.md 8. Other open tabs follow a change straight away.
  - **Everything goes dark**, including Design View, Form View and datasheets, not just the frame around them as in Office's dark theme. This helps students with light sensitivity, at the cost of looking less like the Access they see in the exam.
  - **The board follows the setting** too. If a dark board looks washed out on a projector, choose Light on the board.
  - **How it works:** `app/static/js/theme.js` is a classic script in `<head>`, before the stylesheet, so there's no white flash. It isn't inline, so the CSP is unchanged. Every colour in `game.css` is a token in `:root`, and each theme (`[data-theme="dark"]`, `[data-theme="contrast"]`) only overrides tokens. `--access-ink` is Access red for text (headings), separate from `--access-dark` for fills, because the dark theme needs a light red for text. In Dark and High contrast the status colours are light, so `--on-status` (text on the round marks) is dark there.
  - **Contrast:** every text and background pair actually used passes WCAG AA (4.5:1) in all three themes, apart from disabled text in Light (4.47:1), which was already like that and is exempt.
- **A form locks once its level scores 100** (issue #6). After a perfect shift, Design View is read-only for that level.
  - **Still allowed:** selecting controls, reading the Property Sheet (every property greyed out) and the On Click macro (read-only view), Form View, the brief and more shifts. More shifts can't lower the score, because the best attempt counts (or, in a first-attempt room, only the first).
  - **Turned off:** the control tools, Add Existing Fields, moving, resizing and deleting controls, Tab Order, the Expression Builder, the Macro Builder and Reset form.
  - **Where it's kept:** `sessionStorage` (`frontdesk:complete:<level>`), like the saved form and best score, so it lasts as long as the browser tab. A new tab starts the level fresh, as it always has. Nothing new goes to the server.
- **Students can download their own results** (issue #4) with a "Download my results (CSV)" button on the debrief and leaderboard screens. It calls `POST /api/me/export.csv`.
  - **Rooms:** it works while the room is open or frozen, since "Final results" is when students want it. Closed or expired rooms are refused ("This room has closed, so its results can't be downloaded any more."), even though their rows are still in the database, so the data stays per lesson.
  - **What's in it:** every attempt, with level, attempt, score, time_seconds, counted (yes or no) and submitted_at. `counted` follows the room's attempt mode when the file is downloaded, so it can change if the teacher switches the mode.
  - **No mistakes:** the server keeps only room-wide mistake counts with no link to a player, and that stays as it is.
  - **Only the player's own rows**, found from the token, which goes in the POST body, never the URL, so it stays out of nginx logs and browser history. The file is saved in the browser through a Blob and a temporary `<a download>` link, which the CSP allows.
  - **Refused for removed nicknames** (403), matching the teacher's export, which leaves them out too.
  - **No button when practising**, because there's nothing on the server. The token lasts only as long as the browser tab (and "Leave this room" forgets it), which the teacher accepted.
  - **Waiting scores:** the button first tries to send the offline queue. If scores are still waiting, it says "Some scores haven't reached the server yet, so they aren't in this file."
  - **File name:** `frontdesk-<room code>-<nickname>.csv` with the server's current nickname (after any rename), such as `frontdesk-CK-4821-swift-kestrel.csv`.
  - **Rate limit:** 10 downloads a minute per player (`RATE_EXPORT`), keyed by the token like scores. `safe_csv` moved to `app/csv_files.py` so both exports share it.

## The game and the levels

- **Free text in a number field.** MembershipTypeID is a Number lookup field. When the temp types "Adlt" into a Text Box bound to it, Access refuses the value and the temp deletes it, so the record is saved with no type. The spec's wording is "free text lets 'Adlt' into the table"; the outcome (a bad record) is the same, and this way is true to Access.
- **Combo Box settings are simplified.** Designs store `rowSource`, `boundField` and `displayField` instead of Access's Bound Column, Column Count and Column Widths. The Property Sheet shows the Access properties, worked out from those three and greyed out. The Combo Box Wizard sets them.
- **The Level 2/3 MemberID Combo Box shows Surname.**
- **Selecting several controls** (issue #3) works as in Access: Shift+click or Ctrl+click, a selection box, or Ctrl+A. Some choices:
  - **A selection box selects any control it touches**, which is Access's default (Selection Behavior: Partially Enclosed). It only selects in the section where it starts.
  - **Moving a group** keeps the controls' places relative to each other: the control under the pointer snaps to the grid and the rest follow. The group stops at the top and left edges, so no control gets squashed. An attached label moves with its control just once, even if it's selected too.
  - **Resizing a group** changes every selected control's width and height by the same amount.
  - **A plain click on one control of a group** selects just that one; dragging it moves the whole group.
  - **The Property Sheet shows "Multiple selection"** but no properties. Access shows the properties the controls share and lets you change them all at once; we leave that out to keep the Property Sheet simple, since no level needs it. Select one control to change its properties.
  - **Keyboard users** select everything with Ctrl+A (from a control or the canvas). Tab moves the focus within a multiple selection without losing it; tabbing to a control outside it selects just that control.
- **Changing a control's type:** students delete the control and add a new one from the ribbon or the field list. There's no right-click "Change To". Dragging a Yes/No field makes a Check Box, as Access does.
- **A Yes/No field can't be emptied.** Clearing a Text Box bound to one gives Access's Null error, so the field keeps its default (No).
- **The temp's behaviour** is set out in `docs/engine.md`: lists and ticks are chosen, everything else is typed, and refused values are deleted. Anything unsaved is thrown away with Esc before the next customer. A walk-off closes the form, which saves the record (the bound-form limitation). Walk-offs are never scored.
- **The Macro Builder** flags syntax errors in conditions as you leave the box, as Access does, but a misspelt control name only fails when the macro runs. Level 3's naming lesson depends on that. GoToRecord defaults to Next, so students have to choose New.
- **Add Else and Add Else If** (issue #7) sit at the lower right of an If block, Add Else first, as in Access (Microsoft's Access 2010 Macro Designer article: "in the lower-right-side of the block are Add Else and Add Else If options"). As in Access, they only show while that If block is selected: clicking in it or moving the cursor into it selects it, and with nested Ifs the innermost one is selected. They're hidden with opacity, not removed, so keyboard users can still Tab to them (that selects the block and shows them) and screen readers still find them. Once an If has an Else, only Add Else If is offered. The order of the blocks (If, Else Ifs, Else, End If) and where a new Else If goes (after the last Else If, before the Else) already matched Access.
- **Level 2's starting macro** is an If with no branches and the provided Else. The builder shows it with an empty If condition, and if that's left empty it's dropped again on save.
- **"New in this level" tips** in each brief introduce every feature before a level relies on it, following the course notes.
- **Level 4:** the SubForm Wizard's "Choose from a list" is switched off, so students link the subform themselves (in the wizard's "Define my own" step or the Property Sheet).
- **Level 5:** `txtSessionCount` and `txtTotalHours` are already on the form, unbound, with labels, and students build their Control Source. The `txt` prefix is our choice; the teacher's conventions don't cover calculated controls.
- **Form B levels** have customer questions instead of a shift. A blank answer counts as 0 for counts and totals (DSum of no records is Null), and `Nz(DSum(...),0)` also scores full marks.
- **The Bonus navigation level** isn't built (open decision 7).

## Scoring and the leaderboard

- **Data quality (70 points):** each scored request earns an equal share when right. A wrong outcome earns nothing and loses half a share, so over-strict macros lose marks as well as loose ones. Design points (30) come from each level's `designChecks` in the pack, so the teacher can change weights without code.
- **Time** runs from opening the level to clicking Start the shift. The animation isn't counted, so the speed setting doesn't matter. Time only breaks ties.
- **Scores under 15 seconds are refused** as not plausible (`MIN_LEVEL_TIME_MS`).
- **Mistake counts** ("18 of 27 let Hours = 5 through") come from each player's first attempt at a level. Deleting a score doesn't change them.
- **First-attempt-only rooms** still save later attempts but don't count them, and the student is told so.
- **Exam-style estimate (issue #5, confirmed by the teacher 7 December 2026).** Each level keeps its points out of 100 for the leaderboard, and an Activity 6 estimate out of 14 with bands is shown next to them (SPEC.md 4.7). The teacher chose points plus the estimate (not marks out of 14 only), positive marking for the estimate, all three (points, estimate and band) on the leaderboard, and paraphrased descriptors with no Pearson documents in the repo.
  - **The points keep their penalty.** The teacher's answer was "keep the advice of positive marking". The estimate is marked positively. The points score still takes half a share off for each wrong outcome, because without it an empty Level 2 macro (which lets everything in) would score well and the starting designs would no longer "score badly". If the teacher wants positive marking in the points too, set `WRONG_PENALTY` to 0 in `scoring.js` and update the tests that expect the penalty.
  - **Trait tags.** Directed input, defaults, disabled and locked IDs, Tab Order and naming are trait 1 (interface). The Level 1 Combo Box showing TypeName but storing the ID is trait 3, because the guidance accepts lookups as validation. Level 1's customers are trait 1, Levels 2 and 3's are trait 3, and Levels 4 and 5 (customers and checks) are trait 2, apart from naming the subform control (trait 1).
  - **Unplayed levels count as nothing shown**, so the top band needs every open level. Traits a room's open levels can't show at all are left out rather than counted as zero, so a Levels 1–3 lesson isn't capped by trait 2.
  - **Equal weight per trait**, because the exam judges best fit across traits rather than adding up points. Trait 4 (functionality) is the overall mark.
  - **Scores sent by version 1.2 or earlier** (queued offline during the upgrade) have no trait marks. The server still accepts them, and they count as nothing shown towards the estimate.
  - **Trait 1 was only partly covered** at first. Titles, label wording, asterisks, widths and disabled calculated controls came in issue #17 (below).
  - **The dashboard's player list** has short level headings (L1, L2 and so on, with the full name for screen readers and on hover) and keeps each nickname on one line, so the list fits beside the live board at 1366 × 768 without scrolling sideways, even with a scroll bar. The scroll bar's space is always kept, so the columns don't jump when a room grows.
  - **In the game,** the estimate comes from the best result on each level in that browser tab. The leaderboard works it out on the server from the counted scores, so in a first-attempt-only room the two can differ.
- **Trait 1 checks (issue #17, confirmed by the teacher 7 December 2026).** The teacher agreed the levels, the points and the rules below (SPEC.md 4.7). All the new checks are trait 1, so Levels 4 and 5 now show some trait 1 evidence (naming the subform control, and Enabled = No on the calculated controls).
  - **Where:** form title and clear labels in Level 1; asterisks and widths in Level 3; Enabled = No on the calculated controls in Level 5. Level 2 already has the most to learn, so it's unchanged.
  - **Points:** Level 1: MembershipTypeID control 9, Combo Box shows and stores 4, Inducted 6, the four Text Boxes 1 each, clear labels 4, form title 3. Level 3: names 7, cmdSubmit 3, Data Entry 4, Else branch 7, messages 2, GoToControl 2, required fields marked 3, widths 2. Level 5: DCount 12, DSum 12, Enabled = No 3 each. The partial points for second-best controls in Level 1 were scaled down to match (Option Group 5 of 9 for MembershipTypeID; Option Group 2 and Combo Box 1 of 6 for Inducted).
  - **Form title:** a Label in the Form Header whose Caption isn't empty and isn't just the form's name. We also refuse the Label's own name (Label7), because that's the Caption Access gives a new Label, so leaving it isn't a title. Level 1's starting design no longer has `lblTitle`.
  - **Clear labels:** for the fields the pack lists (FirstName, DateOfBirth, MembershipTypeID: the multi-word ones), the attached Label's Caption must differ from the field name, ignoring case, spaces at the ends and a trailing colon. Surname, Mobile and Inducted already read well. Each field is a third of the points.
  - **Required fields:** the required fields are the controls the submit macro tests with IsNull (or `Is Null`), so the check follows the student's own macro. Each needs an asterisk in its attached Label's Caption; partial points per field. With no IsNull checks at all, the check fails. A Label containing an asterisk and "required" earns a "Nice touch" line in the debrief (`bonus` in the design result) but no points, so the 30 stays 30.
  - **Widths:** the pack gives each field a range in pixels (SessionID 40–120, MemberID 120–300, SessionDate 80–240, Hours 40–100; 37.8 pixels to a centimetre). The starting design has SessionID and Hours 460 wide, as the teacher described the wizard leaving them; MemberID and SessionDate start at a sensible 220. Check Boxes aren't checked. Each field is a quarter of the points. The debrief says "too wide" or "too narrow" rather than giving numbers, so students judge it themselves.
  - **Keyboard users** can't drag a control between sections, so adding a Label from the ribbon with the keyboard puts it in the Form Header when that section is empty. Otherwise it goes in the Detail section as before.
  - **House style** (fonts and colours) is left out for now; it needs new Format properties and drawing in Design View and Form View. It could be a separate issue.

## Server, privacy and security

- **Rate limits:** a class usually shares one school IP address, so the limits per address are generous (for example 120 joins a minute). Scores are limited per player (10 a minute), keyed by the player's token.
- **Player tokens** are stored only as SHA-256 hashes. A token identifies a browser tab's player, not a student. It isn't on SPEC.md 8's list, but it says nothing about the student.
- **`/api/me`** lets the game ask for its current nickname, so a rename from the dashboard keeps the student's own row highlighted.
- **Rename** only offers generated nicknames, so no free text gets in. **Clear scores** keeps the players, so nobody has to join again.
- **If `SECRET_KEY` isn't set**, a random one is made at start-up, rather than using a guessable default. The cost is that the teacher is logged out when the app restarts.
- **Admin changes must be JSON from our own origin** (or `PUBLIC_ORIGIN`). That, plus a SameSite=Strict cookie, stands in for CSRF tokens.
- **Logs:** Gunicorn has no access log, nginx logs without IP addresses, and app logs are kept for `LOG_RETENTION_DAYS` (7).
- **Fonts:** the game uses the system UI font (Segoe UI on school PCs) rather than a bundled font file, so nothing loads from outside. SPEC.md 10 says to bundle fonts, and a bundled open-licence font is still an option if the teacher wants one.

## Build and deployment

- **Flask was added in milestone 2** (earlier than planned) only to serve the page. Rooms and scores came in milestone 3 as planned.
- **Gunicorn:** one `gthread` worker with 100 threads; each open live board holds a thread. The control socket is turned off because the container's files are read-only.
- **`requirements.txt`** is what the server needs; **`requirements-dev.txt`** adds pytest and Playwright.
- **`SCENARIO`** chooses the scenario pack and **`PUBLIC_ORIGIN`** is the site's address. Both are environment settings, so a new pack needs no code change.
- **Pack dates** are written `"2026-11-18"` in the JSON and become real dates when the database loads (`databaseFromPack`).
- **Dialogs finish when a button is clicked**, not on the browser's `close` event, which a background tab can hold back.
