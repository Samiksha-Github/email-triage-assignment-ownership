from typing import Literal
import ollama_client
import openai_client
import claude_client
import demo_data
import personas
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


# Single source of truth: the built-in "default" persona (avoids drift).
DEFAULT_SYSTEM_PROMPT = personas.BUILTIN_PERSONAS["default"]["system_prompt"]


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
