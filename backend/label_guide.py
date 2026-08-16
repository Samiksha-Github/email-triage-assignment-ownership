"""Parse the user-editable Markdown label guide and merge it with Gmail labels."""

from pathlib import Path
import re


GUIDE_FILE = Path(__file__).parent.parent / "LABEL_GUIDE.md"


def _guide_key(name: str) -> str:
    """Match a guide section after number-only Gmail label renames."""
    return "/".join(
        re.sub(r"^\s*\d+\s*-\s*", "", part).strip().casefold()
        for part in name.split("/")
    )


def _description(guide: dict[str, str], name: str) -> str:
    if name in guide:
        return guide[name]
    wanted = _guide_key(name)
    return next((body for label, body in guide.items() if _guide_key(label) == wanted), "")


def load_guide() -> dict[str, str]:
    if not GUIDE_FILE.exists():
        return {}
    text = GUIDE_FILE.read_text(encoding="utf-8")
    sections: dict[str, str] = {}
    matches = list(re.finditer(r"^##\s+(.+?)\s*$", text, re.MULTILINE))
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        body = text[match.end():end].strip()
        sections[match.group(1).strip()] = re.sub(r"\s+", " ", body)
    return sections


def enrich(labels: list[dict]) -> list[dict]:
    guide = load_guide()
    return [
        {**label, "description": _description(guide, label.get("name", ""))}
        for label in labels
    ]


def format_for_prompt(labels: list[dict]) -> str:
    guide = load_guide()
    lines = []
    for label in labels:
        name = label.get("name", "")
        if name in {"INBOX", "SENT", "TRASH", "SPAM"}:
            continue
        description = _description(guide, name) or "No guide description yet; infer conservatively from the label name."
        lines.append(f'- id={label.get("id", "")} | name={name} | meaning={description}')
    return "\n".join(lines)
