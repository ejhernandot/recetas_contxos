FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN mkdir -p /data/images && chown -R 65534:65534 /data

COPY services/media-service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY services/media-service/app ./app
COPY services/common ./common

USER 65534
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
