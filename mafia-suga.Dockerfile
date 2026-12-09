FROM python:3.13-slim
WORKDIR /app
COPY suga-chiqish.zip /tmp/mafia-suga.zip
RUN python -m zipfile -e /tmp/mafia-suga.zip /app && pip install --no-cache-dir -r /app/requirements.txt && rm /tmp/mafia-suga.zip
ENV PORT=8080 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "server.py"]
