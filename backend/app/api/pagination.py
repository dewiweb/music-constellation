"""Pagination helpers."""
from __future__ import annotations

from typing import TypeVar

from app.schemas import Page

T = TypeVar("T")


def make_page(items: list[T], total: int, offset: int, limit: int) -> Page[T]:
    return Page(
        items=items,
        total=total,
        offset=offset,
        limit=limit,
        has_more=offset + limit < total,
    )
