"""Flask extensions, kept here so routes can import them without a circular import."""

from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

# Rate limits live in memory. That works because Gunicorn runs a single worker
# process (SPEC.md 9.1). Limits are set per route in routes_game.py.
limiter = Limiter(get_remote_address, storage_uri="memory://")
