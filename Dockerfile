# Torch-free server image: the LSTM runs as models/*.onnx through onnxruntime (fits Render's 512 MB free tier).
FROM python:3.10-slim

RUN useradd -m -u 1000 user
WORKDIR /home/user/app

COPY --chown=user requirements-deploy.txt .
RUN pip install --no-cache-dir -r requirements-deploy.txt

COPY --chown=user fda ./fda
COPY --chown=user app ./app
COPY --chown=user web ./web
COPY --chown=user models/*.onnx models/*.json ./models/
COPY --chown=user reports ./reports
COPY --chown=user data/calendar ./data/calendar
COPY --chown=user data/static ./data/static
COPY --chown=user data/processed/seg_profile_*.parquet ./data/processed/

# WORKDIR is root-owned: give the app user a writable folder for the usage log and live data
RUN mkdir -p usage data/raw && chown -R user /home/user/app/usage /home/user/app/data
USER user
ENV FDA_FETCH=1 PYTHONUNBUFFERED=1
EXPOSE 7860
# Render injects PORT; fall back to 7860 locally.
CMD ["sh", "-c", "uvicorn app.api:app --host 0.0.0.0 --port ${PORT:-7860}"]
