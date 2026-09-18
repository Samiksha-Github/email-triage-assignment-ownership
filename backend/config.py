import os
from dotenv import load_dotenv

load_dotenv()

GOOGLE_CLIENT_SECRET_PATH = os.getenv("GOOGLE_CLIENT_SECRET_PATH", "client_secret.json")
TOKEN_PATH = os.getenv("TOKEN_PATH", "token.json")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "")
OLLAMA_HOST = os.getenv("OLLAMA_HOST", "http://localhost:11434")
OLLAMA_DEFAULT_MODEL = os.getenv("OLLAMA_DEFAULT_MODEL", "qwen3:4b")
OPENAI_DEFAULT_MODEL = os.getenv("OPENAI_DEFAULT_MODEL", "gpt-4o-mini")
CLAUDE_DEFAULT_MODEL = os.getenv("CLAUDE_DEFAULT_MODEL", "claude-sonnet-4-20250514")
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:8080")

# gmail.modify already covers reading, so requesting gmail.readonly as well only
# made the consent screen longer. Tokens granted before this change keep working.
GMAIL_SCOPES = [
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.compose",
]


def _resolve_demo_mode() -> bool:
    """Demo mode lets the app run with a built-in sample inbox and a keyless AI,
    so anyone can try it without Gmail OAuth or API keys.

    DEMO_MODE=1/true/yes  -> force demo
    DEMO_MODE=0/false/no  -> force live Gmail
    unset                 -> auto: demo when no OAuth token exists yet
    """
    raw = os.getenv("DEMO_MODE", "").strip().lower()
    if raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("0", "false", "no", "off"):
        return False
    return not os.path.exists(TOKEN_PATH)


DEMO_MODE = _resolve_demo_mode()
