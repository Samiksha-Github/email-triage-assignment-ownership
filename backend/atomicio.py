"""Atomic whole-file writes: write to a temp file, then rename over the target.

A crash mid-write leaves the original intact instead of a truncated/corrupt file.
os.replace is atomic on the same filesystem (all our data lives under data/).
"""

import json
import os
import tempfile
from pathlib import Path


def write_text(path, text: str) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp-", suffix=path.suffix)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def write_json(path, data, indent: int = 2) -> None:
    write_text(path, json.dumps(data, indent=indent, ensure_ascii=False))


if __name__ == "__main__":
    # ponytail: the only non-trivial promise here is "target survives a failed write".
    import tempfile as _t
    d = Path(_t.mkdtemp())
    f = d / "x.json"
    write_json(f, {"a": 1})
    assert json.loads(f.read_text()) == {"a": 1}
    # A serialization failure must not clobber the existing good file.
    try:
        write_json(f, {"bad": {1, 2}})  # sets aren't JSON-serializable
    except TypeError:
        pass
    assert json.loads(f.read_text()) == {"a": 1}, "existing file was corrupted"
    assert not any(p.name.startswith(".tmp-") for p in d.iterdir()), "temp file leaked"
    print("atomicio OK")
