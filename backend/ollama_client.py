import httpx
from config import OLLAMA_HOST, OLLAMA_DEFAULT_MODEL


def chat(messages: list[dict], model: str = None) -> str:
    model = model or OLLAMA_DEFAULT_MODEL
    url = f"{OLLAMA_HOST}/api/chat"
    payload = {
        "model": model,
        "messages": messages,
        "stream": False,
        "options": {"num_ctx": 4096},
    }
    resp = httpx.post(url, json=payload, timeout=120)
    resp.raise_for_status()
    data = resp.json()
    return data["message"]["content"]
