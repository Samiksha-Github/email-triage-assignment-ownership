import os
import json
import threading
from google.oauth2.credentials import Credentials
from google.auth.transport.requests import Request
from google.auth.exceptions import RefreshError
from google_auth_oauthlib.flow import InstalledAppFlow
from config import GMAIL_SCOPES, GOOGLE_CLIENT_SECRET_PATH, TOKEN_PATH


class AuthRequired(RuntimeError):
    """Raised when interactive re-auth is needed but we're not allowed to launch it."""


def get_credentials(interactive: bool = False) -> Credentials:
    """Return valid Gmail credentials.

    `interactive` must be True to launch the browser OAuth flow (only setup_auth.py
    does this). In a web request it stays False, so instead of blocking the worker
    on a browser prompt we raise AuthRequired for the caller to surface as an error.
    """
    creds = None
    if os.path.exists(TOKEN_PATH):
        creds = Credentials.from_authorized_user_file(TOKEN_PATH, GMAIL_SCOPES)
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
            except RefreshError:
                # Token revoked/expired beyond refresh -> drop it and re-login.
                creds = None
        if not creds or not creds.valid:
            if not interactive:
                raise AuthRequired(
                    "Gmail authorization expired — reconnect from the app "
                    "(or run `python3 backend/setup_auth.py`)."
                )
            flow = InstalledAppFlow.from_client_secrets_file(
                GOOGLE_CLIENT_SECRET_PATH, GMAIL_SCOPES
            )
            creds = flow.run_local_server(port=0)
        with open(TOKEN_PATH, "w") as f:
            f.write(creds.to_json())
    return creds


# ── In-app re-authentication (for the "Reconnect Gmail" button) ────────────────
# Local-first: the server opens the user's browser for Google consent and, on
# success, writes a fresh token.json. Runs in a background thread so the HTTP
# request that triggered it returns immediately.

_reauth = {"in_progress": False, "error": None}


def is_authorized() -> bool:
    try:
        get_credentials(interactive=False)
        return True
    except Exception:
        return False


def start_reauth(on_done=None) -> None:
    if _reauth["in_progress"]:
        return
    _reauth.update(in_progress=True, error=None)

    def _run():
        try:
            flow = InstalledAppFlow.from_client_secrets_file(
                GOOGLE_CLIENT_SECRET_PATH, GMAIL_SCOPES
            )
            creds = flow.run_local_server(port=0)  # opens the browser, waits for consent
            with open(TOKEN_PATH, "w") as f:
                f.write(creds.to_json())
            if on_done:
                on_done()
        except Exception as e:  # surfaced to the UI via /auth/status
            _reauth["error"] = str(e)
        finally:
            _reauth["in_progress"] = False

    threading.Thread(target=_run, daemon=True).start()


def reauth_status() -> dict:
    return {
        "authorized": is_authorized(),
        "in_progress": _reauth["in_progress"],
        "error": _reauth["error"],
    }
