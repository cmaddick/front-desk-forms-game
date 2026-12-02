# Front Desk: one small image, the Flask app served by Gunicorn (SPEC.md 9.1).
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    BEHIND_PROXY=1

# Run as an ordinary user, not root.
RUN groupadd --system frontdesk \
 && useradd --system --gid frontdesk --home-dir /app --no-create-home frontdesk \
 && mkdir -p /data \
 && chown frontdesk:frontdesk /data

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY scenarios ./scenarios
COPY manage.py gunicorn.conf.py ./

USER frontdesk
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=4).status == 200 else 1)"

CMD ["gunicorn", "--config", "gunicorn.conf.py", "app:create_app()"]
