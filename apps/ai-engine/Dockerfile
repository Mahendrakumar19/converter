FROM python:3.12-slim

WORKDIR /app

# Install FFmpeg & FFprobe for media extraction and rendering
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-ml.txt ./
RUN pip install --no-cache-dir -r requirements.txt -r requirements-ml.txt

COPY app ./app
COPY tests ./tests

RUN mkdir -p /app/models/whisper /tmp/ai-engine-media

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
