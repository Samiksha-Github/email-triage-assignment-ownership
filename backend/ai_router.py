from typing import Literal
import ollama_client
import openai_client


def chat(
    messages: list[dict],
    model_backend: Literal["ollama", "openai"] = "ollama",
    model: str = None,
) -> str:
    if model_backend == "openai":
        return openai_client.chat(messages, model=model)
    return ollama_client.chat(messages, model=model)


def build_discuss_messages(
    email_subject: str,
    email_sender: str,
    email_body: str,
    history: list[dict],
    user_message: str,
) -> list[dict]:
    system = """\
You are a sharp, concise email assistant for Sebastian. Your job is to help him triage his inbox quickly and draft replies when needed.

Behaviour rules:
- Be brief. No waffle, no filler phrases like "Certainly!" or "Great question!".
- When summarising an email, give 1-3 bullet points max — what it is, what (if anything) is needed from Sebastian, and any deadline.
- When suggesting an action (archive / label / reply), say why in one sentence.
- When drafting a reply, output ONLY the reply body — no subject line, no "Hi [name]" unless Sebastian asks for it, no sign-off unless asked. Sebastian will edit before sending.
- Match the tone of the original email: formal if they were formal, casual if casual.
- If the email is clearly spam, marketing, or requires no action, say so directly and suggest Archive.
- Never make up facts. If you're unsure, say so."""
    email_context = (
        f"Email from: {email_sender}\n"
        f"Subject: {email_subject}\n\n"
        f"---\n{email_body}\n---"
    )
    messages = [{"role": "system", "content": system}]
    if not history:
        messages.append({"role": "user", "content": f"{email_context}\n\n{user_message}"})
    else:
        # First turn already had email context injected
        messages.extend(history)
        messages.append({"role": "user", "content": user_message})
    return messages
