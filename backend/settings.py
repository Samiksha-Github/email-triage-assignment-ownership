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
    },
    "theme": "dark",  # "dark" | "light"
    "ai_persona": "default",
    "default_model": "openai",
}


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


def load() -> dict:
    if not SETTINGS_FILE.exists():
        return {**DEFAULTS}
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        # Merge with defaults so new keys are always present
        merged = {**DEFAULTS}
        for key, val in saved.items():
            if key == "features" and isinstance(val, dict):
                merged["features"] = {**DEFAULTS["features"], **val}
            else:
                merged[key] = val
        return merged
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
