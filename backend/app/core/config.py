"""Application configuration."""
import os
from pathlib import Path
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""
    
    # Server
    host: str = "0.0.0.0"
    port: int = 8000
    debug: bool = False
    
    # Paths
    data_dir: Path = Path("data")
    people_dir: Path = Path("data/people")
    
    # Google Cloud Storage (optional - falls back to local storage)
    gcs_bucket: str | None = None
    gcs_credentials_path: str | None = None
    
    # Face recognition
    detection_score_threshold: float = 0.5
    embedding_distance_threshold: float = 0.6
    upscale_factor: float = 1.5
    
    # Audio cooldown
    audio_cooldown_seconds: float = 30.0
    
    # InsightFace model
    insightface_model: str = "buffalo_l"
    
    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


settings = Settings()

# Ensure directories exist
settings.data_dir.mkdir(parents=True, exist_ok=True)
settings.people_dir.mkdir(parents=True, exist_ok=True)

