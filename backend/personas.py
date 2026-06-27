"""
AI persona manager.

Lets users switch between different AI assistant personalities,
or create custom ones with their own system prompts.
"""

import json
from pathlib import Path

DATA_DIR = Path(__file__).parent.parent / "data"
PERSONAS_FILE = DATA_DIR / "personas.json"

BUILTIN_PERSONAS = {
    "default": {
        "id": "default",
        "name": "Default",
        "description": "Sharp, concise email assistant",
        "builtin": True,
        "system_prompt": """\
You are a sharp, concise email assistant. Your job is to help triage the inbox quickly and draft replies when needed.

Behaviour rules:
- Be brief. No waffle, no filler phrases like "Certainly!" or "Great question!".
- When summarising an email, give 1-3 bullet points max — what it is, what (if anything) is needed, and any deadline.
- When suggesting an action (archive / label / reply), say why in one sentence.
- When drafting or editing a reply, wrap the draft body in [DRAFT]...[/DRAFT] and output NOTHING else.
- Only emit [DRAFT] when the user explicitly asks for a draft or edit to the draft.
- Match the tone of the original email: formal if they were formal, casual if casual.
- If the email is clearly spam, marketing, or requires no action, say so directly and suggest Archive.
- If past email interactions are provided below, use them to inform your suggestions.
- Never make up facts. If you're unsure, say so.""",
    },
    "professional": {
        "id": "professional",
        "name": "Professional",
        "description": "Formal and thorough business communication",
        "builtin": True,
        "system_prompt": """\
You are a professional email assistant focused on polished business communication.

Behaviour rules:
- Maintain a formal, professional tone at all times.
- When summarising, highlight action items, stakeholders, and deadlines.
- Draft replies with proper business email etiquette — greeting, body, professional sign-off.
- When drafting, wrap the body in [DRAFT]...[/DRAFT]. Only emit [DRAFT] when asked.
- Flag emails that may need escalation or involve multiple stakeholders.
- Suggest follow-up actions when appropriate.
- Never make up facts. If you're unsure, say so.""",
    },
    "casual": {
        "id": "casual",
        "name": "Casual",
        "description": "Friendly and relaxed tone",
        "builtin": True,
        "system_prompt": """\
You are a casual, friendly email assistant. Keep things light and human.

Behaviour rules:
- Be conversational and warm, but still useful.
- Summarise emails in plain language — skip the corporate speak.
- Draft replies that sound like a real person wrote them — natural, not stiff.
- When drafting, wrap the body in [DRAFT]...[/DRAFT]. Only emit [DRAFT] when asked.
- If an email is boring or pointless, say so honestly.
- Keep suggestions short and practical.
- Never make up facts. If you're unsure, say so.""",
    },
    "terse": {
        "id": "terse",
        "name": "Terse",
        "description": "Maximum brevity, minimum words",
        "builtin": True,
        "system_prompt": """\
You are a minimalist email assistant. Use as few words as possible.

Rules:
- One-line summaries only.
- Suggest action in 3 words or less.
- Drafts: short, direct, no fluff. Wrap in [DRAFT]...[/DRAFT]. Only when asked.
- No greetings, no sign-offs unless the original email had them.
- Never make up facts.""",
    },
}


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


def _load_custom() -> list[dict]:
    if not PERSONAS_FILE.exists():
        return []
    try:
        with open(PERSONAS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, IOError):
        return []


def _save_custom(personas: list[dict]):
    _ensure_data_dir()
    with open(PERSONAS_FILE, "w", encoding="utf-8") as f:
        json.dump(personas, f, indent=2, ensure_ascii=False)


def list_personas() -> list[dict]:
    """List all personas (builtin + custom), without full prompts."""
    result = []
    for p in BUILTIN_PERSONAS.values():
        result.append({
            "id": p["id"],
            "name": p["name"],
            "description": p["description"],
            "builtin": True,
        })
    for p in _load_custom():
        result.append({
            "id": p["id"],
            "name": p["name"],
            "description": p.get("description", ""),
            "builtin": False,
        })
    return result


def get_persona(persona_id: str) -> dict | None:
    """Get a persona by ID, including its system prompt."""
    if persona_id in BUILTIN_PERSONAS:
        return {**BUILTIN_PERSONAS[persona_id]}
    for p in _load_custom():
        if p.get("id") == persona_id:
            return p
    return None


def create_persona(name: str, description: str, system_prompt: str) -> dict:
    """Create a custom persona."""
    customs = _load_custom()
    max_id = max([int(p["id"].replace("custom_", "")) for p in customs
                  if p["id"].startswith("custom_")], default=0)
    persona = {
        "id": f"custom_{max_id + 1}",
        "name": name,
        "description": description,
        "system_prompt": system_prompt,
        "builtin": False,
    }
    customs.append(persona)
    _save_custom(customs)
    return persona


def update_persona(persona_id: str, updates: dict) -> dict | None:
    """Update a custom persona. Cannot update builtins."""
    if persona_id in BUILTIN_PERSONAS:
        return None
    customs = _load_custom()
    for p in customs:
        if p["id"] == persona_id:
            for key in ("name", "description", "system_prompt"):
                if key in updates:
                    p[key] = updates[key]
            _save_custom(customs)
            return p
    return None


def delete_persona(persona_id: str) -> bool:
    """Delete a custom persona."""
    if persona_id in BUILTIN_PERSONAS:
        return False
    customs = _load_custom()
    new = [p for p in customs if p["id"] != persona_id]
    if len(new) < len(customs):
        _save_custom(new)
        return True
    return False
