from typing import Literal
import ollama_client
import openai_client
import claude_client
import demo_data
from config import DEMO_MODE


def chat(
    messages: list[dict],
    model_backend: Literal["ollama", "openai", "claude"] = "ollama",
    model: str = None,
) -> str:
    if DEMO_MODE:
        return demo_data.demo_reply(messages)
    if model_backend == "openai":
        return openai_client.chat(messages, model=model)
    if model_backend == "claude":
        return claude_client.chat(messages, model=model)
    return ollama_client.chat(messages, model=model)


DEFAULT_SYSTEM_PROMPT = """\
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
- Never make up facts. If you're unsure, say so."""


def build_discuss_messages(
    email_subject: str,
    email_sender: str,
    email_body: str,
    history: list[dict],
    user_message: str,
    rag_context: str = "",
    system_prompt_override: str = None,
) -> list[dict]:
    system = system_prompt_override or DEFAULT_SYSTEM_PROMPT
    email_context = (
        f"\n\n--- Current email ---\n"
        f"From: {email_sender}\n"
        f"Subject: {email_subject}\n\n"
        f"{email_body}\n"
        f"--- End of email ---"
    )
    if rag_context:
        email_context += f"\n\n{rag_context}"
    messages = [{"role": "system", "content": system + email_context}]
    messages.extend(history)
    messages.append({"role": "user", "content": user_message})
    return messages
