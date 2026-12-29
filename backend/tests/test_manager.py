from __future__ import annotations

import asyncio
import shutil
from pathlib import Path

import pytest

from app.config import BackendConfig
from app.library import BeetsValidationError, LibraryManager
from app.library.beets import file_sha256


def run(coro):
    return asyncio.run(coro)


def test_install_upload_replaces_database_and_invalid_upload_rolls_back(
    backend_config: BackendConfig, beets_database: Path, tmp_path: Path
) -> None:
    manager = LibraryManager(backend_config)
    run(manager.initialize())
    assert manager.state == "empty"

    upload = tmp_path / "upload-valid.db"
    shutil.copy2(beets_database, upload)
    run(manager.install_upload(upload))
    assert manager.state == "ready"
    assert manager.status().stats is not None
    assert manager.status().stats.track_count == 4
    original_hash = file_sha256(backend_config.library_path)

    invalid = tmp_path / "invalid.db"
    invalid.write_text("definitely not sqlite")
    with pytest.raises(BeetsValidationError):
        run(manager.install_upload(invalid))

    assert manager.state == "ready"
    assert file_sha256(backend_config.library_path) == original_hash
