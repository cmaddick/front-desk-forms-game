# Changelog

What changed in each release of Front Desk. Versions are explained in `docs/releasing.md`.

## [Unreleased]

## [1.3.0] - 2026-12-07

### Added

- **Select several controls at once in Design View** (#3), as in Access. Shift+click or Ctrl+click adds a control to the selection or takes it out, dragging a box on an empty part of a section selects every control the box touches, and Ctrl+A selects them all. Dragging, the resize handle, the arrow keys (Shift + arrow keys to resize) and Delete then act on the whole selection. Attached labels move with their controls. The Property Sheet shows "Multiple selection".
- **Exam-style marks** (#5): alongside the points, the game estimates a mark out of 14 for Activity 6 (Interface and functionality), in the exam's bands, using positive marking (SPEC.md 4.7).
  - The debrief shows what the level gives evidence for under each trait (Interface; Criteria and calculations; Validation and automation), its band and what's still to show, plus the overall estimate. The level list shows the estimate too.
  - The Overall tab of the leaderboard shows each player's estimate and band next to their points. The ranking still uses points.
  - The dashboard's player list shows each player's estimate. To fit beside the board at 1366 × 768, its level columns are now headed L1, L2 and so on, and the list scrolls when the room is big. The CSV export adds the points for each trait and an `overall` row per player with their estimate and band.
  - Each design check and each level's customers are tagged with a `trait` in the scenario pack, so the teacher can change what counts towards which trait without code.
- **Students can download their own results** (#4). A **Download my results (CSV)** button on the debrief and leaderboard screens saves every attempt the student made in the room: level, attempt, score, time in seconds, whether it counts on the board, and when it was submitted. It works while the room is open or frozen, not once it has closed, and not for a removed nickname. There's no button when practising. Scores still waiting to be sent are sent first, and the student is told if some still haven't reached the server.
- **More interface checks for Trait 1** (#17), each with a "New in this level" tip:
  - Level 1 starts without a title. Students add one in the Form Header and reword the Labels Access captions with field names (DateOfBirth becomes Date of birth).
  - Level 3 starts with the Form Wizard's full-width boxes for SessionID and Hours. Students resize them and put an asterisk (*) in the Labels of the fields the submit macro checks with IsNull. A "* required" note gets a "Nice touch" in the debrief, with no extra points.
  - Level 5 checks that both calculated controls have Enabled set to No.
  - The points are rebalanced so each level's design checks still add up to 30.
  - Adding a Label from the keyboard puts it in the Form Header when that's empty, so keyboard users can add a title too.

### Fixed

- **Add Else and Add Else If in the Macro Builder now match Access** (#7). They were the wrong way round: Add Else now comes first and Add Else If second, at the lower right of the If block. As in Access, they only show on the If block you've selected (click in it, or Tab into it).

### On the server

- The database gets three new columns (`trait1`, `trait2`, `trait3` on `scores`) by itself when the app starts. Nothing to do beyond the usual update. Scores sent before the update count as nothing shown towards the estimate.

## [1.2.0] - 2026-12-07

### Added

- The whole test suite runs on GitHub for every pull request into `main` or `release`, and again before each release: if any test fails, the release isn't published.

### Changed

- **A level's form locks once it scores 100** (#6). After a perfect shift, Design View becomes read-only: the student can still select controls, read the Property Sheet and macros, try the form in Form View and run more shifts, but can't add, move, delete or change anything, and Reset form is turned off. The debrief and the level list say the form is locked. The lock lasts as long as the browser tab, like the saved form and best score.

### On the server

- Nothing to do beyond the usual update.

## [1.1.0] - 2026-12-03

### Added

- `@claude` in an issue or pull request asks Claude for help, and it replies as `claude[bot]` (see `CONTRIBUTING.md`).
- **Dark mode and high contrast** (#8): a Theme list in the app bar of the game, the projector's leaderboard and the teacher dashboard, with Light (the default), Dark, High contrast and Match my computer. The choice is remembered on that computer and other open tabs follow it.

### On the server

- Nothing to do beyond the usual update.

## [1.0.1] - 2026-12-03

### Fixed

- The nginx example (`deploy/nginx-frontdesk.conf`) stopped nginx from starting on Ubuntu 22.04, whose nginx 1.18 doesn't understand `http2 on;`. It now uses `listen 443 ssl http2;`, which works on every version.

### Added

- Releases publish themselves: merging into the `release` branch tags the version and publishes a GitHub release, with notes from this changelog plus the issues fixed since the last release.
- `CONTRIBUTING.md`: how to report issues, make changes and publish a release.

### On the server

- Nothing to do beyond the usual update. If nginx won't start with `unknown directive "http2"`, replace `listen 443 ssl;`, `listen [::]:443 ssl;` and `http2 on;` in `/etc/nginx/sites-available/frontdesk` with `listen 443 ssl http2;` and `listen [::]:443 ssl http2;`, then run `sudo nginx -t && sudo systemctl reload nginx`.

## [1.0.0] - 2026-12-02

The first release: everything in SPEC.md's milestones 1–7.

### For students

- Five levels with the Cliffside Climbing Wall scenario:
  1. **Pick the control:** directed input with Combo Boxes, Option Groups and Check Boxes, starting from an empty form with a "Fields to place" checklist.
  2. **Check it in the macro:** Default Value, Enabled and Locked, and validation in cmdSubmit's macro, using the Macro Builder.
  3. **Name it, save it, clear it:** naming controls and the button, Data Entry, and finishing the Else branch. Includes the bound-form limitation.
  4. **Link it:** a Subform/Subreport with Link Master Fields and Link Child Fields.
  5. **Totals on the main form:** DCount and DSum calculated controls, built in the Expression Builder.
- An Access-style Design View (ribbon, Add Existing Fields, Property Sheet, wizards, Tab Order) and Form View.
- The temp's shift (Levels 1–3) or customer questions (Levels 4–5), then a debrief that explains every mistake.
- Joining a room with a generated nickname, and a live leaderboard with the student's own row highlighted. The game keeps working offline.

### For the teacher

- A dashboard at `/admin`:
  - create rooms;
  - freeze, reopen, close and clear them;
  - rename and remove players, and delete scores;
  - export CSV;
  - see the most common mistakes.
- A projector board at `/board/<code>`.

### For the server

- Docker image and Compose file, Gunicorn, an nginx example, daily backups (14 days kept), and `manage.py` backup, restore and check-packs.
- Settings: `ADMIN_PASSWORD_HASH`, `SECRET_KEY`, `PUBLIC_ORIGIN`, `DATA_DIR`, `LOG_RETENTION_DAYS`, `DEFAULT_ATTEMPT_MODE`, `SCENARIO`.
- First install: follow the README's "Deploying on the server".

### Not in this release

- The Bonus navigation level (SPEC.md 16, item 7).
