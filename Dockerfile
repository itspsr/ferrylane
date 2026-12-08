FROM python:3.13-slim
WORKDIR /app
COPY ferrylane/ ./ferrylane/
COPY ferry.py .
USER 65534:65534
EXPOSE 8765
ENTRYPOINT ["python", "-B", "ferry.py"]
