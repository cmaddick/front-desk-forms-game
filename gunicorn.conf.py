"""Gunicorn settings for the server (SPEC.md 9.1).

One worker process keeps everything in a single process, so the in-memory rate
limits work. Threads let many live leaderboards stay open at once: each open
board holds one thread, so 100 threads is enough for about three classes plus
their projectors. Raise `threads` if more boards will be open at the same time.
"""

bind = "0.0.0.0:8000"
workers = 1
worker_class = "gthread"
threads = 100

# Live board streams are long requests. With gthread the worker keeps checking
# in while requests run, so this timeout doesn't cut streams off.
timeout = 60
graceful_timeout = 15
keepalive = 5

# No access log: it would record students' IP addresses (SPEC.md 8).
# App messages and errors go to standard output, which Docker keeps.
accesslog = None
errorlog = "-"
loglevel = "info"

# Gunicorn's control socket isn't needed, and the container's files are read-only.
control_socket_disable = True
