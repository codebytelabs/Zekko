FROM python:3.11-slim

WORKDIR /app

# Install dependencies
RUN pip install --no-cache-dir flask requests flask-cors

# Copy application
COPY app.py .
COPY templates/ templates/
COPY static/ static/

EXPOSE 8080

ENV PYTHONUNBUFFERED=1
ENV FLASK_ENV=production
ENV ZEKKO_RPC_URL=http://localhost:26657
ENV REFRESH_INTERVAL=3000

CMD ["python", "-m", "flask", "run", "--host=0.0.0.0", "--port=8080"]
