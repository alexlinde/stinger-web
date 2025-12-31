"""Storage abstraction for local filesystem and Google Cloud Storage."""
import io
import logging
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Optional, BinaryIO
from datetime import timedelta

from .config import settings

logger = logging.getLogger(__name__)


class StorageBackend(ABC):
    """Abstract base class for storage backends."""

    @abstractmethod
    def upload(self, path: str, data: bytes, content_type: str) -> str:
        """Upload data and return the public URL."""
        pass

    @abstractmethod
    def download(self, path: str) -> Optional[bytes]:
        """Download data from storage."""
        pass

    @abstractmethod
    def delete(self, path: str) -> bool:
        """Delete a file from storage."""
        pass

    @abstractmethod
    def exists(self, path: str) -> bool:
        """Check if a file exists."""
        pass

    @abstractmethod
    def list_files(self, prefix: str) -> list[str]:
        """List all files with the given prefix."""
        pass

    @abstractmethod
    def get_url(self, path: str) -> str:
        """Get a URL for accessing the file."""
        pass


class LocalStorageBackend(StorageBackend):
    """Local filesystem storage backend."""

    def __init__(self, base_dir: Path):
        self.base_dir = base_dir
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _get_path(self, path: str) -> Path:
        return self.base_dir / path

    def upload(self, path: str, data: bytes, content_type: str) -> str:
        file_path = self._get_path(path)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_bytes(data)
        logger.info("Uploaded to local storage: %s", path)
        return self.get_url(path)

    def download(self, path: str) -> Optional[bytes]:
        file_path = self._get_path(path)
        if not file_path.exists():
            return None
        return file_path.read_bytes()

    def delete(self, path: str) -> bool:
        file_path = self._get_path(path)
        if file_path.exists():
            file_path.unlink()
            logger.info("Deleted from local storage: %s", path)
            return True
        return False

    def exists(self, path: str) -> bool:
        return self._get_path(path).exists()

    def list_files(self, prefix: str) -> list[str]:
        prefix_path = self._get_path(prefix)
        if not prefix_path.exists():
            return []
        
        files = []
        for item in prefix_path.rglob("*"):
            if item.is_file():
                relative = item.relative_to(self.base_dir)
                files.append(str(relative))
        return files

    def get_url(self, path: str) -> str:
        # Return API endpoint for local files
        # The path structure is: people/{name}/photos/{filename} or people/{name}/theme.mp3
        parts = Path(path).parts
        if len(parts) >= 3 and parts[0] == "people":
            person_name = parts[1]
            if parts[2] == "photos" and len(parts) >= 4:
                return f"/api/people/{person_name}/photos/{parts[3]}/file"
            elif parts[2].endswith(('.mp3', '.wav', '.m4a', '.MP3', '.WAV', '.M4A')):
                return f"/api/people/{person_name}/theme/file"
        return f"/api/files/{path}"

    def get_local_path(self, path: str) -> Path:
        """Get the local filesystem path for a file."""
        return self._get_path(path)


class GCSStorageBackend(StorageBackend):
    """Google Cloud Storage backend."""

    def __init__(self, bucket_name: str, credentials_path: Optional[str] = None):
        from google.cloud import storage

        if credentials_path:
            self.client = storage.Client.from_service_account_json(credentials_path)
        else:
            # Use default credentials (ADC)
            self.client = storage.Client()

        self.bucket_name = bucket_name
        self.bucket = self.client.bucket(bucket_name)
        logger.info("Initialized GCS storage backend with bucket: %s", bucket_name)

    def upload(self, path: str, data: bytes, content_type: str) -> str:
        blob = self.bucket.blob(path)
        blob.upload_from_string(data, content_type=content_type)
        logger.info("Uploaded to GCS: gs://%s/%s", self.bucket_name, path)
        return self.get_url(path)

    def download(self, path: str) -> Optional[bytes]:
        blob = self.bucket.blob(path)
        if not blob.exists():
            return None
        return blob.download_as_bytes()

    def delete(self, path: str) -> bool:
        blob = self.bucket.blob(path)
        if blob.exists():
            blob.delete()
            logger.info("Deleted from GCS: gs://%s/%s", self.bucket_name, path)
            return True
        return False

    def exists(self, path: str) -> bool:
        blob = self.bucket.blob(path)
        return blob.exists()

    def list_files(self, prefix: str) -> list[str]:
        blobs = self.client.list_blobs(self.bucket_name, prefix=prefix)
        return [blob.name for blob in blobs]

    def get_url(self, path: str) -> str:
        """Get a signed URL for accessing the file (valid for 1 hour)."""
        blob = self.bucket.blob(path)
        url = blob.generate_signed_url(
            expiration=timedelta(hours=1),
            method="GET",
        )
        return url

    def get_public_url(self, path: str) -> str:
        """Get the public URL (requires bucket to be public)."""
        return f"https://storage.googleapis.com/{self.bucket_name}/{path}"


def get_storage_backend() -> StorageBackend:
    """Get the configured storage backend."""
    if settings.gcs_bucket:
        return GCSStorageBackend(
            bucket_name=settings.gcs_bucket,
            credentials_path=settings.gcs_credentials_path,
        )
    else:
        return LocalStorageBackend(settings.people_dir)


# Global storage instance
storage = get_storage_backend()

