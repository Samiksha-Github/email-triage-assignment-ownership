from typing import Literal
import ollama_client
import claude_client


def chat(
    messages: list[dict],
    model_backend: Literal["ollama", "claude"] = "ollama",
    model: str = None,
) -> str:
    if model_backend == "claude":
        return claude_client.chat(messages, model=model)
    return ollama_client.chat(messages, model=model)


def build_discuss_messages(
    email_subject: str,
    email_sender: str,
    email_body: str,
    history: list[dict],
    user_message: str,
) -> list[dict]:
    system = (
        "You are an email assistant helping the user triage and respond to emails. "
        "You have access to the email below. Help the user decide what to do or draft a reply. "
        "When asked to draft a reply, produce ONLY the reply body text — no subject line, no 'Dear...' unless requested, no meta-commentary."
    )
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
