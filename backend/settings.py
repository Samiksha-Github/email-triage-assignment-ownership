"""
Persistent settings manager.

Stores user preferences in a local JSON file. All features can be
toggled on/off from the settings page.
"""

import json
from pathlib import Path

import atomicio

DATA_DIR = Path(__file__).parent.parent / "data"
SETTINGS_FILE = DATA_DIR / "settings.json"

DEFAULTS = {
    "features": {
        "analytics": True,
        "sender_reputation": True,
        "rules_engine": True,
        "streaks": True,
        "smart_replies": True,
        # Email HTML is rendered with a strict CSP until you ask for the images,
        # so tracking pixels don't fire just because you looked at the message.
        "block_remote_content": True,
    },
    "theme": "dark",  # "dark" | "light"
    "ai_persona": "default",
    "default_model": "openai",
    "queue_include_read": False,  # "All inbox" mode survives a reload
}


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


_cache: dict | None = None
_cache_mtime: float | None = None


def load() -> dict:
    # is_feature_enabled() hits this several times per request; cache by file
    # mtime so we don't re-read + re-parse the JSON each call. save() bumps the
    # mtime, which invalidates the cache automatically.
    global _cache, _cache_mtime
    try:
        mtime = SETTINGS_FILE.stat().st_mtime
    except FileNotFoundError:
        return {**DEFAULTS}
    if _cache is not None and mtime == _cache_mtime:
        return {**_cache}
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        merged = {**DEFAULTS}
        for key, val in saved.items():
            if key == "features" and isinstance(val, dict):
                merged["features"] = {**DEFAULTS["features"], **val}
            else:
                merged[key] = val
        _cache, _cache_mtime = merged, mtime
        return {**merged}
    except (json.JSONDecodeError, IOError):
        return {**DEFAULTS}


def save(settings: dict) -> None:
    atomicio.write_json(SETTINGS_FILE, settings)


def get(key: str, default=None):
    s = load()
    return s.get(key, default)


def is_feature_enabled(feature: str) -> bool:
    s = load()
    return s.get("features", {}).get(feature, True)
