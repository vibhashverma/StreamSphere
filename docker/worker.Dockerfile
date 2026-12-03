FROM python:3.13-slim
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* && pip install --no-cache-dir --upgrade pip
WORKDIR /app
COPY apps/media-worker/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY apps/media-worker ./apps/media-worker
COPY media ./media
RUN useradd --uid 1000 --create-home worker && mkdir -p .local/storage .local/test-media && chown -R worker .local
ENV FFMPEG_PATH=/usr/bin/ffmpeg FFPROBE_PATH=/usr/bin/ffprobe PYTHONUNBUFFERED=1
USER worker
WORKDIR /app/apps/media-worker
CMD ["python", "main.py"]
