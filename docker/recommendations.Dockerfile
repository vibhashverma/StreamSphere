FROM python:3.13-slim
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* && pip install --no-cache-dir --upgrade pip
WORKDIR /app
COPY apps/recommendations/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY apps/recommendations ./apps/recommendations
RUN useradd --uid 1000 --create-home reco
USER reco
WORKDIR /app/apps/recommendations
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8600", "--no-access-log"]
