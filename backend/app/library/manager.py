"""Lifecycle and atomic replacement of the local beets library/index pair."""
from __future__ import annotations

import asyncio
import os
import shutil
import time
from pathlib import Path

from app.config import INDEX_SCHEMA_VERSION, BackendConfig
from app.library.beets import file_sha256
from app.library.index import build_index, read_index_meta
from app.library.repository import LibraryRepository
from app.schemas import LibraryStats, LibraryStatus


class LibraryManager:
    """Owns the mutable library state for the backend process."""

    def __init__(self, config: BackendConfig):
        self.config = config
        self._lock = asyncio.Lock()
        self._state: str = "empty"
        self._error: str | None = None
        self._meta: dict[str, str] = {}
        self.config.data_dir.mkdir(parents=True, exist_ok=True)

    @property
    def repository(self) -> LibraryRepository:
        return LibraryRepository(self.config.index_path)

    @property
    def state(self) -> str:
        return self._state

    @property
    def ready(self) -> bool:
        return self._state == "ready"

    def _ensure_index(self) -> dict[str, str]:
        library = self.config.library_path
        if not library.exists():
            return {}

        fingerprint = file_sha256(library)
        meta = read_index_meta(self.config.index_path)
        if (
            meta.get("schema_version") == str(INDEX_SCHEMA_VERSION)
            and meta.get("source_fingerprint") == fingerprint
        ):
            return meta

        return build_index(library, self.config.index_path)

    async def initialize(self) -> None:
        """Load or rebuild the index in a worker thread."""
        async with self._lock:
            if not self.config.library_path.exists():
                self._state = "empty"
                self._error = None
                self._meta = {}
                return

            self._state = "indexing"
            self._error = None
            try:
                self._meta = await asyncio.to_thread(self._ensure_index)
                self._state = "ready" if self._meta else "empty"
            except Exception as exc:  # startup must not kill the desktop shell
                self._state = "error"
                self._error = str(exc)
                self._meta = {}

    async def rebuild(self) -> None:
        async with self._lock:
            if not self.config.library_path.exists():
                self._state = "empty"
                return
            self._state = "indexing"
            self._error = None
            try:
                self._meta = await asyncio.to_thread(
                    build_index, self.config.library_path, self.config.index_path
                )
                self._state = "ready"
            except Exception as exc:
                self._state = "error"
                self._error = str(exc)
                raise

    def _backup_current_library(self) -> Path | None:
        source = self.config.library_path
        if not source.exists():
            return None
        backup_dir = self.config.data_dir / "backups"
        backup_dir.mkdir(parents=True, exist_ok=True)
        backup = backup_dir / f"library-{time.strftime('%Y%m%d-%H%M%S')}.db"
        shutil.copy2(source, backup)

        backups = sorted(backup_dir.glob("library-*.db"), key=lambda path: path.stat().st_mtime)
        for old in backups[:-3]:
            old.unlink(missing_ok=True)
        return backup

    async def install_upload(self, uploaded_path: Path) -> None:
        """Validate, index and atomically install an uploaded beets database.

        The existing library/index pair remains active until the new database has been
        fully validated and indexed. The uploaded file is consumed by this operation.
        """
        async with self._lock:
            previous_state = self._state
            previous_error = self._error
            previous_meta = dict(self._meta)
            candidate_index = self.config.data_dir / f".candidate-index-{time.time_ns()}.db"
            backup: Path | None = None
            replaced_library = False

            self._state = "indexing"
            self._error = None
            try:
                # Validation and indexing happen before the user's current database is touched.
                meta = await asyncio.to_thread(build_index, uploaded_path, candidate_index)

                backup = await asyncio.to_thread(self._backup_current_library)
                await asyncio.to_thread(os.replace, uploaded_path, self.config.library_path)
                replaced_library = True
                await asyncio.to_thread(os.replace, candidate_index, self.config.index_path)

                self._meta = meta
                self._state = "ready"
                self._error = None
            except Exception:
                # Roll back the source database when the index replacement failed after the
                # database replacement. Both operations are local file renames/copies, so this
                # rollback is small and deterministic.
                if replaced_library:
                    try:
                        if backup is not None:
                            shutil.copy2(backup, self.config.library_path)
                        else:
                            self.config.library_path.unlink(missing_ok=True)
                    except OSError:
                        pass
                candidate_index.unlink(missing_ok=True)
                uploaded_path.unlink(missing_ok=True)
                self._state = previous_state
                self._error = previous_error
                self._meta = previous_meta
                raise

    def status(self) -> LibraryStatus:
        stats: LibraryStats | None = None
        if self.ready:
            try:
                stats = LibraryStats(**self.repository.stats())
            except Exception as exc:
                self._state = "error"
                self._error = str(exc)

        return LibraryStatus(
            state=self._state,
            source_path=(
                str(self.config.library_path) if self.config.library_path.exists() else None
            ),
            stats=stats,
            error=self._error,
            schema_version=(
                int(self._meta["schema_version"]) if "schema_version" in self._meta else None
            ),
            fingerprint=self._meta.get("source_fingerprint"),
        )
