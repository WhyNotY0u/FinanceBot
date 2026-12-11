FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MPLCONFIGDIR=/tmp/matplotlib
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 10001 finance && useradd -u 10001 -g finance -M finance \
    && install -d -o finance -g finance -m 700 /app/data /app/backups
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/ app/
COPY migrations/ migrations/
COPY alembic.ini .
USER finance
CMD ["sh", "-c", "umask 077 && alembic upgrade head && exec python -m app.main"]
