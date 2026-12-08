# Front Desk — Access forms game

A self-hosted web game that teaches Microsoft Access form concepts for BTEC Level 3 IT Unit 2 (Part B, Activity 6): directed input, validation in the submit macro, naming and Data Entry, subforms, and D-function totals. Students play in the browser on school PCs, with a live class leaderboard that uses generated nicknames.

**Status:** version 1.3.0 (SPEC.md milestones 1–7, plus fixes, a dark mode, a form lock at 100, exam-style marks and a results download). Levels 1–5 are playable, students join rooms with generated nicknames, scores go to a live leaderboard, and the teacher runs rooms from the dashboard at `/admin`. Before the first lesson, settle the open decisions in SPEC.md section 16; `docs/decisions.md` lists them.

**Branches:** `release` is the production version that the school server runs, and each release has a GitHub release and a tag such as `v1.0.0`. `main` is the development (nightly) branch, where new work lands first. See `docs/releasing.md` and `CHANGELOG.md`.

- `SPEC.md` — the full build specification
- `CLAUDE.md` — standing instructions for Claude Code sessions working on this repo
- `CONTRIBUTING.md` — how to make a change, report an issue or publish a release
- `docs/decisions.md` — decisions made while building, and what's still open
- `docs/development.md` — notes for working on the code and running the tests
- `docs/releasing.md` — branches, versions and how to make a release
- `docs/engine.md` — how the game engine works and the formats it uses
- `docs/course-context.md` — background on the course, exam and teaching conventions

## What's in the repo

| Path | What it is |
|---|---|
| `app/__init__.py` | `create_app()`, the settings and logging |
| `app/routes_game.py` | the student pages and API (SPEC.md 9.4) |
| `app/routes_admin.py` | the teacher dashboard's API (SPEC.md 7) |
| `app/db.py` | all the SQL, in one place, plus backup and restore |
| `app/leaderboard.py`, `app/nicknames.py`, `app/scenarios.py` | ranking, the nickname word lists, loading scenario packs |
| `app/static/js/engine/` | the game engine (runs in the browser): expressions, macros, D functions, forms, the shift, scoring |
| `app/static/js/ui/`, `app/static/js/net/` | the game's screens, and talking to the server |
| `scenarios/` | the Cliffside Climbing Wall pack and the schema every pack must pass |
| `manage.py` | command-line helper: database, password hash, rooms, packs, backup, restore |
| `Dockerfile`, `docker-compose.yml`, `gunicorn.conf.py`, `frontdesk.env.example` | running it on the server |
| `deploy/nginx-frontdesk.conf`, `deploy/backup.sh` | the nginx example and the daily backup script |
| `tests/` | pytest tests: the engine and the game in a real browser, the API, a 60-player load test, Edge/Chrome checks |

## Running it on your own computer

You need Python 3 (current release). On Windows (PowerShell):

```
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python -m playwright install chromium
python manage.py hash-password
```

On Linux or macOS, activate with `. .venv/bin/activate` instead.

Then start the app with the hash from `hash-password`. In PowerShell, keep the single quotes, because the hash contains `$`:

```
$env:ADMIN_PASSWORD_HASH = 'paste the hash here'
$env:SECRET_KEY = 'any long random text'
flask --app app run --debug
```

On Linux or macOS use `export ADMIN_PASSWORD_HASH='...'` instead.

- The teacher dashboard is at `http://127.0.0.1:5000/admin`. Log in and create a room; it gets a code such as `CK-4821`.
- Students open `http://127.0.0.1:5000`, type the code and pick a nickname, or choose "Practise without joining a room".
- The projector board is at `/board/CK-4821`. On the room's dashboard page, click **Show the board full screen**.

`--debug` is for your own computer only, never the server. The database is `data/frontdesk.sqlite3`.

## Deploying on the server

These steps start from a clean Linux server (Ubuntu or Debian) with Docker Engine and the Compose plugin, nginx and certbot installed. They use `games.example.co.uk` as the subdomain: use your own. If the server already runs other things, this setup keeps Front Desk separate: its own container, data volume, Compose network, nginx server block and subdomain, and its own credentials (SPEC.md 11).

1. **DNS.** At your domain's DNS provider, add an `A` record for the subdomain pointing at the server's IP address (and an `AAAA` record if the server has IPv6). Check it with `dig +short games.example.co.uk` before going on.

2. **Get the code.**

   ```
   sudo git clone --branch release https://github.com/cmaddick/front-desk-forms-game.git /opt/front-desk
   cd /opt/front-desk
   ```

   The server follows the `release` branch, which only changes when a new version is released. The repository is private, so the server needs read access: add a GitHub deploy key for the server, or use a personal access token with read-only access when git asks for a password.

3. **Settings.** Copy the example file, then make the password hash and a secret key:

   ```
   sudo cp frontdesk.env.example frontdesk.env
   sudo chmod 600 frontdesk.env
   sudo docker compose run --rm frontdesk python manage.py hash-password
   python3 -c "import secrets; print(secrets.token_hex(32))"
   ```

   Put the hash in `ADMIN_PASSWORD_HASH` and the random value in `SECRET_KEY` (keep the single quotes), and set `PUBLIC_ORIGIN` to `https://games.example.co.uk`.

4. **Start it.**

   ```
   sudo docker compose up -d --build
   sudo docker compose ps
   curl http://127.0.0.1:8085/healthz
   ```

   `ps` should show the container as `healthy`, and `curl` should print `{"status":"ok","version":"1.0.0"}` (with the current version). The app only listens on 127.0.0.1:8085, so nothing outside the server can reach it until nginx is set up.

5. **Let's Encrypt certificate.**

   ```
   sudo certbot certonly --nginx -d games.example.co.uk
   ```

   certbot sets up automatic renewal itself.

6. **nginx.** Copy the example server block, change the subdomain in it (four places), and turn it on:

   ```
   sudo cp deploy/nginx-frontdesk.conf /etc/nginx/sites-available/frontdesk
   sudo nano /etc/nginx/sites-available/frontdesk
   sudo ln -s /etc/nginx/sites-available/frontdesk /etc/nginx/sites-enabled/frontdesk
   sudo nginx -t && sudo systemctl reload nginx
   ```

   It redirects http to https, turns off buffering for the live boards, and logs requests without IP addresses.

7. **Check it from school.** Log in at `https://games.example.co.uk/admin` and create a room. From a student account on a school PC, join it and play a level. If the board shows "Updating every few seconds" instead of "Live", the school's filter is blocking the live stream. The game falls back to checking every 5 seconds, which works, but ask school IT to allow the subdomain (SPEC.md 16, item 4).

8. **Daily backups.** Add the backup script to root's crontab (`sudo crontab -e`):

   ```
   0 2 * * * /opt/front-desk/deploy/backup.sh >> /var/log/frontdesk-backup.log 2>&1
   ```

   Each night it closes rooms older than 24 hours, makes a backup with SQLite's own backup command (safe while the game is running) and copies it to `/var/backups/frontdesk`. Backups more than 14 days old are deleted. Run `sudo /opt/front-desk/deploy/backup.sh` once by hand to check it works.

### Updating

When a new version is released, read its notes on the repository's GitHub Releases page (or in `CHANGELOG.md`) for anything the server needs first. Then:

```
cd /opt/front-desk
sudo deploy/backup.sh
sudo git pull
sudo docker compose up -d --build
sudo docker compose ps
curl http://127.0.0.1:8085/healthz
```

`healthz` shows the new version number. The data volume is kept. Open leaderboards reconnect by themselves, and students' scores wait in their browsers during the few seconds of the restart.

### Restoring from a backup

```
cd /opt/front-desk
sudo docker compose stop frontdesk
sudo docker compose cp /var/backups/frontdesk/frontdesk-2026-12-01.sqlite3 frontdesk:/data/restore.sqlite3
sudo docker compose run --rm frontdesk python manage.py restore /data/restore.sqlite3 --yes
sudo docker compose start frontdesk
```

`restore` checks the backup with SQLite's integrity check before using it.

### Settings

All of these go in `frontdesk.env`:

| Setting | What it does |
|---|---|
| `ADMIN_PASSWORD_HASH` | the teacher's password hash (`python manage.py hash-password`) |
| `SECRET_KEY` | signs the login cookie. If it isn't set, the teacher is logged out whenever the app restarts |
| `PUBLIC_ORIGIN` | the site's address, such as `https://games.example.co.uk` |
| `DATA_DIR` | where the database, backups and logs live (`/data` in the container) |
| `LOG_RETENTION_DAYS` | days of app log files kept in `DATA_DIR/logs` (default 7; 0 = none) |
| `DEFAULT_ATTEMPT_MODE` | `best` or `first`: which score counts in new rooms |
| `SCENARIO` | which scenario pack the game uses (default `cliffside`) |

## Debugging

- **Run it locally** with `flask --app app run --debug` (see above). The debugger and automatic reload are for your own computer only: the server runs Gunicorn without them.
- **Logs on the server:**
  - App messages and errors: `sudo docker compose logs -f`, or the last 100 lines with `sudo docker compose logs --tail 100`.
  - The same messages are kept for `LOG_RETENTION_DAYS` days in the volume: `sudo docker compose exec frontdesk tail -n 50 /data/logs/frontdesk.log`.
  - nginx writes to `/var/log/nginx/frontdesk.access.log` and `frontdesk.error.log`.
  - No log records IP addresses.
- **Look inside the database** with the `sqlite3` command (`sudo apt install sqlite3`). Work on a fresh copy, not the live file:

  ```
  sudo docker compose exec frontdesk python manage.py backup --dir /tmp/look
  sudo docker compose cp frontdesk:/tmp/look/. /tmp/look/
  sqlite3 /tmp/look/frontdesk-*.sqlite3
  ```

  Useful queries: `.tables`, `SELECT code, status, expires_at FROM rooms;`, and `SELECT nickname, level, score FROM scores JOIN players ON players.id = scores.player_id;`.
- **Run the tests** on your own computer: `pytest` (after installing `requirements-dev.txt` and `python -m playwright install chromium`). The browser tests run the game in headless Chromium, plus Microsoft Edge and Google Chrome where they're installed.
- **Common problems:**
  - Login says no admin password has been set up: `ADMIN_PASSWORD_HASH` is missing from `frontdesk.env`. Restart with `docker compose up -d` after fixing it.
  - The teacher keeps being logged out: set `SECRET_KEY`.
  - The board says "Updating every few seconds": the live stream is being blocked, by a school filter or by nginx buffering. Check the `stream` location in the nginx config.
  - A score is refused as "faster than the level can be played": it came in under 15 seconds, which only happens when something is wrong.
  - More than about 100 boards open at once: each open board holds one of Gunicorn's 100 threads. Raise `threads` in `gunicorn.conf.py`.

## Adding a scenario pack

1. Copy `scenarios/cliffside.json` to a new file in `scenarios/` and give it a new `id`. Change the business, tables, sample data, customer queues and questions. Keep the level ids (`level1` to `level5`): the game's screens expect them.
2. Check it: `python manage.py check-packs`. Every problem is listed with where it is. A broken pack is skipped when the app starts, and never stops the game.
3. Set `SCENARIO` to the new id in `frontdesk.env` and restart the app.

`docs/engine.md` explains every part of a pack. Keep to the rules in CLAUDE.md: generic scenarios only, Access naming, and no validation outside the submit macro.

## The teacher dashboard

At `/admin`, after logging in with the admin password:

- **Create a room:** choose the open levels, and whether the best attempt or only the first attempt counts.
- **Run a room:**
  - **Freeze** shows "Final results" and stops new scores. **Reopen** undoes it.
  - **Close** ends the room.
  - **Clear scores** deletes every score but keeps the players.
- **Settings:** change the open levels and the attempt mode at any time.
- **Moderate:**
  - **Rename** gives a player one of three new generated nicknames.
  - **Remove** takes a player off the board.
  - **Delete** removes a single score.
- **Export CSV:** one row per player and level (nickname, level, score, time in seconds and the points shown for each exam trait), then an `overall` row per player with their total points, Activity 6 estimate out of 14 and band. The estimate (SPEC.md 4.7) is a guide to how the work would sit in the exam's bands, not a real mark.
- **Most common mistakes:** for example "18 of 27 let Hours = 5 through", from each player's first attempt.

The login lasts 8 hours. The cookie is HttpOnly, SameSite=Strict and Secure, and login attempts are limited to 5 a minute and 30 an hour.

## Themes

The app bar's **Theme** list has Light (the default), Dark, High contrast and Match my computer. The choice is remembered by that browser, and the board and the dashboard use it too. A dark board can look washed out on some projectors: if so, choose Light on the board.

## How the leaderboard works

- Each room has an Overall tab and a tab per open level. Higher scores rank first, and time only breaks ties. The Overall tab also shows each player's exam-style Activity 6 estimate out of 14 and its band; it doesn't change the order.
- Boards update live through Server-Sent Events. If the stream is blocked, the page checks every 5 seconds instead.
- If the server can't be reached, the game carries on. Scores wait in the browser and are sent when the connection comes back, and the board says "Leaderboard offline".
- The server refuses scores above 100, times under 15 seconds, levels that aren't open, and anything from a frozen or closed room. Each player can send 10 scores a minute.
- Rooms close by themselves after 24 hours.
- **Students can download their own results** with **Download my results (CSV)** on the debrief and leaderboard screens: every attempt they made in the room, with a `counted` column showing which one the board uses (under the room's attempt mode at the time). It works while the room is open or frozen, but not once it has closed, and not for a removed nickname. It only works in the browser tab they played in, so remind students to download before closing the tab.
