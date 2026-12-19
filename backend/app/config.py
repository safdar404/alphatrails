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
        # Set SECRET_KEY in production. A random key is generated otherwise,
        # which logs everyone out on restart.
        # Without SECRET_KEY, a key is derived from the (private) database address so that every
        # server instance signs tokens the same way; with SQLite a random key is used.
        self.secret_key = os.getenv("SECRET_KEY") or (
            hashlib.sha256(("terrafleet-jwt:" + self.database_url).encode()).hexdigest()
            if not self.database_url.startswith("sqlite") else secrets.token_urlsafe(48))
        self.token_minutes = int(os.getenv("TOKEN_MINUTES", "480"))
        self.cors_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
        self.seed_demo = os.getenv("SEED_DEMO", "true").lower() == "true"
        # Private admin sign-in. Set ADMIN_PASSWORD (and optionally ADMIN_EMAIL) as secret environment
        # variables on the host; never in the code. When set, the public demo accounts are switched off
        # unless KEEP_DEMO_LOGINS=true.
        self.admin_email = os.getenv("ADMIN_EMAIL", "admin@terrafleet.io").strip().lower()
        self.admin_password = os.getenv("ADMIN_PASSWORD", "")
        self.keep_demo_logins = os.getenv("KEEP_DEMO_LOGINS", "false").lower() == "true"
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
