FROM python:3.11-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY drivesentinel ./drivesentinel
COPY dashboard ./dashboard

ENV PYTHONUNBUFFERED=1
# docker-compose.yml picks the command for each service.
CMD ["python", "-m", "drivesentinel.demo", "--report"]
