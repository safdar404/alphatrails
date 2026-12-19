import os
import secrets


class Settings:
    """Runtime settings, read from environment variables."""

    def __init__(self) -> None:
        url = os.getenv("DATABASE_URL", "sqlite:///./terrafleet.db")
        # Hosting providers often hand out postgres:// URLs; SQLAlchemy needs the driver named.
        if url.startswith("postgres://"):
            url = "postgresql+psycopg://" + url[len("postgres://"):]
        elif url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        self.database_url = url
        # Set SECRET_KEY in production. A random key is generated otherwise,
        # which logs everyone out on restart.
        self.secret_key = os.getenv("SECRET_KEY") or secrets.token_urlsafe(48)
        self.token_minutes = int(os.getenv("TOKEN_MINUTES", "480"))
        self.cors_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
        self.seed_demo = os.getenv("SEED_DEMO", "true").lower() == "true"
        self.osrm_url = os.getenv("OSRM_URL", "").rstrip("/")  # e.g. https://router.project-osrm.org
        self.avg_speed_kmh = float(os.getenv("AVG_SPEED_KMH", "65"))
        self.tracking_interval_s = float(os.getenv("TRACKING_INTERVAL_S", "2"))
        self.sim_speedup = float(os.getenv("SIM_SPEEDUP", "120"))  # simulated seconds per real second
        self.serve_frontend = os.getenv("SERVE_FRONTEND", "true").lower() == "true"


settings = Settings()
