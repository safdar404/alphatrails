# TerraFleet API on Hugging Face Spaces (Docker SDK, free CPU).
# The Space builds straight from the GitHub repository, so it always runs the latest code:
# use "Factory rebuild" in the Space settings after pushing changes to GitHub.
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 user
WORKDIR /home/user
ARG REPO=https://github.com/safdar404/alphatrails.git
ADD https://api.github.com/repos/safdar404/alphatrails/git/refs/heads/main /tmp/version.json
RUN git clone --depth 1 "$REPO" app && pip install --no-cache-dir -r app/backend/requirements.txt && chown -R user /home/user
USER user
WORKDIR /home/user/app/backend
ENV PORT=7860 SERVE_FRONTEND=true
EXPOSE 7860
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips=*"]
