"""Persistent, token-based ownership for emails currently in the triage queue.

A message ID identifies the email, not the browser assignment. Each reservation
therefore receives a fresh, unguessable claim token. State-changing operations
must present the token that owns the current reservation.

The module is designed for this application's local, single-process deployment.
SQLite provides atomic transitions between request threads without adding an
external service.
"""

from __future__ import annotations

import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Optional

DATA_DIR = Path(__file__).parent.parent / "data"
DB_PATH = DATA_DIR / "queue_reservations.sqlite3"
LEASE_SECONDS = 30 * 60

_SCHEMA_LOCK = threading.Lock()
_INITIALIZED_PATHS: set[str] = set()


def _now() -> float:
    """Wall-clock seconds are persisted so leases survive process restarts."""
    return time.time()


def _connect() -> sqlite3.Connection:
    path = Path(DB_PATH)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 10000")
    connection.execute("PRAGMA foreign_keys = ON")
    _ensure_schema(connection, path)
    return connection


@contextmanager
def _connection():
    connection = _connect()
    try:
        yield connection
    finally:
        connection.close()


def _ensure_schema(connection: sqlite3.Connection, path: Path) -> None:
    key = str(path.resolve())
    if key in _INITIALIZED_PATHS:
        return
    with _SCHEMA_LOCK:
        if key in _INITIALIZED_PATHS:
            return
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS queue_reservations (
                message_id TEXT PRIMARY KEY,
                claim_token TEXT NOT NULL UNIQUE,
                status TEXT NOT NULL CHECK (status IN ('reserved', 'processing', 'handled')),
                lease_expires_at REAL,
                updated_at REAL NOT NULL
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_queue_reservations_status "
            "ON queue_reservations(status, lease_expires_at)"
        )
        _INITIALIZED_PATHS.add(key)


def _expire_leases(connection: sqlite3.Connection, now: float) -> None:
    # A request that is still processing is protected only for its bounded lease.
    # If the process dies mid-action, another request can eventually recover it.
    connection.execute(
        "DELETE FROM queue_reservations "
        "WHERE status IN ('reserved', 'processing') "
        "AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
        (now,),
    )


def try_reserve(message_id: str) -> Optional[str]:
    """Atomically reserve a message and return its new ownership token."""
    now = _now()
    token = secrets.token_urlsafe(32)
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        _expire_leases(connection, now)
        cursor = connection.execute(
            "INSERT OR IGNORE INTO queue_reservations "
            "(message_id, claim_token, status, lease_expires_at, updated_at) "
            "VALUES (?, ?, 'reserved', ?, ?)",
            (message_id, token, now + LEASE_SECONDS, now),
        )
        connection.commit()
        return token if cursor.rowcount == 1 else None


def reserve_specific(message_id: str) -> Optional[str]:
    """Claim a particular message, used when an undone item is shown again."""
    return try_reserve(message_id)


def get_reserved_ids() -> set[str]:
    """Return unexpired reservations, recovering any abandoned leases first."""
    now = _now()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        _expire_leases(connection, now)
        rows = connection.execute(
            "SELECT message_id FROM queue_reservations "
            "WHERE status IN ('reserved', 'processing')"
        ).fetchall()
        connection.commit()
    return {row["message_id"] for row in rows}


def get_handled_ids() -> set[str]:
    with _connection() as connection:
        rows = connection.execute(
            "SELECT message_id FROM queue_reservations WHERE status = 'handled'"
        ).fetchall()
    return {row["message_id"] for row in rows}


def begin_action(message_id: str, claim_token: str) -> bool:
    """Compare-and-transition the current owner's reservation to processing.

    The transition happens before external side effects. Once processing starts,
    another request cannot take the message while that action is in progress.
    """
    now = _now()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        _expire_leases(connection, now)
        cursor = connection.execute(
            "UPDATE queue_reservations "
            "SET status = 'processing', lease_expires_at = ?, updated_at = ? "
            "WHERE message_id = ? AND claim_token = ? "
            "AND status = 'reserved' AND lease_expires_at > ?",
            (now + LEASE_SECONDS, now, message_id, claim_token, now),
        )
        connection.commit()
        return cursor.rowcount == 1


def finish_action(message_id: str, claim_token: str) -> bool:
    """Mark a successfully processed message as handled, retaining undo ownership."""
    now = _now()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "UPDATE queue_reservations "
            "SET status = 'handled', lease_expires_at = NULL, updated_at = ? "
            "WHERE message_id = ? AND claim_token = ? AND status = 'processing'",
            (now, message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def restore_after_action(message_id: str, claim_token: str) -> bool:
    """Restore a reservation after a failed action or a non-completing draft."""
    now = _now()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "UPDATE queue_reservations "
            "SET status = 'reserved', lease_expires_at = ?, updated_at = ? "
            "WHERE message_id = ? AND claim_token = ? AND status = 'processing'",
            (now + LEASE_SECONDS, now, message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def begin_undo(message_id: str, claim_token: str) -> bool:
    """Atomically take the completed action into an undo transition."""
    now = _now()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "UPDATE queue_reservations "
            "SET status = 'processing', lease_expires_at = ?, updated_at = ? "
            "WHERE message_id = ? AND claim_token = ? AND status = 'handled'",
            (now + LEASE_SECONDS, now, message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def finish_undo(message_id: str, claim_token: str) -> bool:
    """Delete ownership only after the undo side effects have succeeded."""
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "DELETE FROM queue_reservations "
            "WHERE message_id = ? AND claim_token = ? AND status = 'processing'",
            (message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def abort_undo(message_id: str, claim_token: str) -> bool:
    """Keep an action undoable if its external undo operation fails."""
    now = _now()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "UPDATE queue_reservations "
            "SET status = 'handled', lease_expires_at = NULL, updated_at = ? "
            "WHERE message_id = ? AND claim_token = ? AND status = 'processing'",
            (now, message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def release_reserved(message_id: str, claim_token: str) -> bool:
    """Release an unused prefetch reservation; never releases handled work."""
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "DELETE FROM queue_reservations "
            "WHERE message_id = ? AND claim_token = ? AND status = 'reserved'",
            (message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def release_handled(message_id: str, claim_token: str) -> bool:
    """Release a handled row after a valid undo operation."""
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "DELETE FROM queue_reservations "
            "WHERE message_id = ? AND claim_token = ? AND status = 'handled'",
            (message_id, claim_token),
        )
        connection.commit()
        return cursor.rowcount == 1


def release_snoozed(message_id: str) -> bool:
    """Return a snoozed message to the queue when the user explicitly wakes it."""
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        cursor = connection.execute(
            "DELETE FROM queue_reservations "
            "WHERE message_id = ? AND status = 'handled'",
            (message_id,),
        )
        connection.commit()
        return cursor.rowcount == 1


def current_claim(message_id: str) -> Optional[dict]:
    """Read-only diagnostic used by tests and the investigation report."""
    with _connection() as connection:
        row = connection.execute(
            "SELECT message_id, claim_token, status, lease_expires_at "
            "FROM queue_reservations WHERE message_id = ?",
            (message_id,),
        ).fetchone()
    return dict(row) if row else None


def reset() -> None:
    """Clear assignment state on demo reset and app startup."""
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute("DELETE FROM queue_reservations")
        connection.commit()
