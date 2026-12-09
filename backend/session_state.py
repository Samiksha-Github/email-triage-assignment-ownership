"""Thread-safe in-memory session state. Resets on app restart."""

import threading

_marked_read_ids: set[str] = set()
_state_lock = threading.RLock()


def mark_seen(message_id: str) -> None:
    with _state_lock:
        _marked_read_ids.add(message_id)


def unmark_seen(message_id: str) -> None:
    with _state_lock:
        _marked_read_ids.discard(message_id)


def is_seen(message_id: str) -> bool:
    with _state_lock:
        return message_id in _marked_read_ids


def get_seen_ids() -> frozenset[str]:
    with _state_lock:
        return frozenset(_marked_read_ids)


def reset() -> None:
    with _state_lock:
        _marked_read_ids.clear()
