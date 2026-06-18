import anthropic
from config import ANTHROPIC_API_KEY, CLAUDE_DEFAULT_MODEL


def chat(messages: list[dict], model: str = None) -> str:
    model = model or CLAUDE_DEFAULT_MODEL
    client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
    # Convert from openai-style {role, content} to Anthropic format
    anthropic_messages = [
        {"role": m["role"], "content": m["content"]}
        for m in messages
        if m["role"] in ("user", "assistant")
    ]
    system_msgs = [m["content"] for m in messages if m["role"] == "system"]
    system = system_msgs[0] if system_msgs else None

    kwargs = {"model": model, "max_tokens": 2048, "messages": anthropic_messages}
    if system:
        kwargs["system"] = system

    response = client.messages.create(**kwargs)
    return response.content[0].text
