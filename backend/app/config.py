import hashlib
import os
import secrets


class Settings:
    """Runtime settings, read from environment variables."""

    def __init__(self) -> None:
        # Serverless hosts have a read-only app folder: fall back to /tmp until a database is linked.
        default_db = "sqlite:////tmp/terrafleet.db" if os.getenv("VERCEL") else "sqlite:///./terrafleet.db"
        url = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL") or default_db
        # Hosting providers often hand out postgres:// URLs; SQLAlchemy needs the driver named.
        if url.startswith("postgres://"):
            url = "postgresql+psycopg://" + url[len("postgres://"):]
        elif url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        self.database_url = url
        production = bool(os.getenv("VERCEL") or os.getenv("RENDER") or
                          os.getenv("ENVIRONMENT", "").lower() == "production")
        configured_secret = os.getenv("SECRET_KEY")
        if production and not configured_secret:
            raise RuntimeError("SECRET_KEY must be configured in production.")
        # Keep a stable key across instances. Production must provide its own secret;
        # development can use a local fallback for convenience.
        self.secret_key = configured_secret or (
            hashlib.sha256(("terrafleet-jwt:" + self.database_url).encode()).hexdigest()
            if not self.database_url.startswith("sqlite") else secrets.token_urlsafe(48))
        self.token_minutes = int(os.getenv("TOKEN_MINUTES", "480"))
        configured_origins = os.getenv("CORS_ORIGINS")
        if production and not configured_origins:
            raise RuntimeError("CORS_ORIGINS must be explicitly configured in production.")
        self.cors_origins = [o.strip() for o in (configured_origins or "*").split(",") if o.strip()]
        if production and "*" in self.cors_origins:
            raise RuntimeError("Wildcard CORS is not allowed in production; list trusted origins.")
        self.seed_demo = os.getenv("SEED_DEMO", "false" if production else "true").lower() == "true"
        # Road-following routes. Defaults to the public OSRM demo server; set OSRM_URL="" to switch off,
        # or point it at your own OSRM server for production traffic.
        self.osrm_url = os.getenv("OSRM_URL", "https://router.project-osrm.org").rstrip("/")
        self.avg_speed_kmh = float(os.getenv("AVG_SPEED_KMH", "65"))
        self.tracking_interval_s = float(os.getenv("TRACKING_INTERVAL_S", "2"))
        self.sim_speedup = float(os.getenv("SIM_SPEEDUP", "20"))  # simulated seconds per real second (20x keeps street-level tracking smooth)
        self.serverless = bool(os.getenv("VERCEL"))
        self.serve_frontend = os.getenv("SERVE_FRONTEND", "false" if self.serverless else "true").lower() == "true"
        # background: a task moves vehicles and pushes WebSocket updates (normal servers)
        # on_request: positions catch up when the API is called; clients poll (serverless hosts)
        # off: no simulation (use with a real GPS feed)
        default_mode = "on_request" if self.serverless else ("background" if self.tracking_interval_s > 0 else "off")
        self.tracking_mode = os.getenv("TRACKING_MODE", default_mode)
        # restart finished demo runs so the demo fleet keeps moving
        self.demo_loop = os.getenv("DEMO_LOOP", "true" if self.seed_demo else "false").lower() == "true"


settings = Settings()
