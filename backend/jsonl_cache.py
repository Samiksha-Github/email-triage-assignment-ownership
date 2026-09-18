"""Parsed JSONL, cached until the file changes.

email_history.jsonl is re-read on every card (sender reputation) and after every
action (header stats). It only grows, so parsing it each time got slower the more
you triaged. The cache is keyed on (mtime, size), so an append or rewrite by any
module invalidates it. Callers must treat the returned records as read-only.
"""

import json
import threading
from pathlib import Path

_lock = threading.Lock()
_cache: dict[str, tuple[tuple[int, int], list[dict]]] = {}


def read_records(path: Path) -> list[dict]:
    try:
        stat = path.stat()
    except FileNotFoundError:
        return []
    key = (stat.st_mtime_ns, stat.st_size)
    with _lock:
        hit = _cache.get(str(path))
        if hit and hit[0] == key:
            return hit[1]
    records = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    with _lock:
        _cache[str(path)] = (key, records)
    return records
