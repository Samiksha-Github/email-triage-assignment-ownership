import importlib
import os
import sys
from pathlib import Path

import pytest

# Tests always run against the built-in sample inbox, never a real Gmail token.
os.environ["DEMO_MODE"] = "1"

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Every module that writes under data/. Each test gets its own empty directory so
# the suite never touches (or depends on) your real history, settings, or rules.
_DATA_FILES = {
    "action_log": ["LOG_FILE", "HISTORY_FILE"],
    "analytics": ["HISTORY_FILE"],
    "demo_data": ["HISTORY_FILE", "RULES_FILE", "SEEDED_MARKER"],
    "email_history": ["HISTORY_FILE"],
    "personas": ["PERSONAS_FILE"],
    "queue_reservations": ["DB_PATH"],
    "rules_engine": ["RULES_FILE"],
    "sender_reputation": ["HISTORY_FILE"],
    "settings": ["SETTINGS_FILE"],
    "snooze": ["SNOOZE_FILE"],
    "streaks": ["STREAKS_FILE"],
}


@pytest.fixture(autouse=True)
def isolated_data(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    for module_name, attrs in _DATA_FILES.items():
        module = importlib.import_module(module_name)
        monkeypatch.setattr(module, "DATA_DIR", data_dir)
        for attr in attrs:
            monkeypatch.setattr(module, attr, data_dir / getattr(module, attr).name)
    settings = importlib.import_module("settings")
    monkeypatch.setattr(settings, "_cache", None)
    monkeypatch.setattr(settings, "_cache_mtime", None)
    session_state = importlib.import_module("session_state")
    queue_reservations = importlib.import_module("queue_reservations")
    session_state.reset()
    queue_reservations.reset()
    yield data_dir
    session_state.reset()
    queue_reservations.reset()
