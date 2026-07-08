"""In-memory session state. Resets on app restart."""

_marked_read_ids: set[str] = set()


def mark_seen(message_id: str) -> None:
    _marked_read_ids.add(message_id)


def unmark_seen(message_id: str) -> None:
    _marked_read_ids.discard(message_id)


def is_seen(message_id: str) -> bool:
    return message_id in _marked_read_ids


def get_seen_ids() -> set[str]:
    return frozenset(_marked_read_ids)


def reset() -> None:
    _marked_read_ids.clear()
