"""Local session authentication for the desktop backend."""
from __future__ import annotations

import secrets

from fastapi import HTTPException, Request, status


def _constant_time_equal(left: str, right: str) -> bool:
    return secrets.compare_digest(left.encode("utf-8"), right.encode("utf-8"))


def require_auth(request: Request) -> None:
    """Require the per-launch bearer token.

    Media elements cannot conveniently set Authorization headers, so only stream/artwork
    endpoints also accept the same token as a query parameter. The token is random per
    application launch and never persisted.
    """
    expected = request.app.state.config.auth_token
    authorization = request.headers.get("authorization", "")
    if authorization.startswith("Bearer "):
        provided = authorization.removeprefix("Bearer ").strip()
        if _constant_time_equal(provided, expected):
            return

    media_endpoint = request.url.path.endswith(("/stream", "/artwork"))
    if media_endpoint:
        provided = request.query_params.get("token", "")
        if provided and _constant_time_equal(provided, expected):
            return

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing or invalid local session token",
        headers={"WWW-Authenticate": "Bearer"},
    )
