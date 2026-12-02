#!/usr/bin/env bash
# Daily backup of the Front Desk database (SPEC.md 11).
#
# Run it from cron on the server, from anywhere, for example at 2am:
#   0 2 * * * /opt/front-desk/deploy/backup.sh >> /var/log/frontdesk-backup.log 2>&1
#
# It closes rooms older than 24 hours, makes a backup with SQLite's own backup
# command inside the container (safe while the game is running), copies it out
# to BACKUP_DIR on the server, and deletes backups older than KEEP_DAYS days.

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/frontdesk}"
KEEP_DAYS="${KEEP_DAYS:-14}"

cd "$(dirname "$0")/.."
mkdir -p "$BACKUP_DIR"

docker compose exec -T frontdesk python manage.py close-expired
docker compose exec -T frontdesk python manage.py backup --keep "$KEEP_DAYS"

today="$(date -u +%F)"   # the app names backups by the UTC date
docker compose cp "frontdesk:/data/backups/frontdesk-${today}.sqlite3" "$BACKUP_DIR/"

# Delete copies on the server that are KEEP_DAYS or more days old (by the date in the name).
cutoff="$(date -u -d "-${KEEP_DAYS} days" +%F)"
for file in "$BACKUP_DIR"/frontdesk-*.sqlite3; do
    [ -e "$file" ] || continue
    day="$(basename "$file" .sqlite3)"
    day="${day#frontdesk-}"
    if [[ "$day" < "$cutoff" || "$day" == "$cutoff" ]]; then
        rm -- "$file"
    fi
done

echo "$(date -u +%FT%TZ) backed up to $BACKUP_DIR/frontdesk-${today}.sqlite3"
