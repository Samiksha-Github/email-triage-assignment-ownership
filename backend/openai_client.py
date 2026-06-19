from openai import OpenAI
from config import OPENAI_API_KEY, OPENAI_DEFAULT_MODEL


def chat(messages: list[dict], model: str = None) -> str:
    model = model or OPENAI_DEFAULT_MODEL
    client = OpenAI(api_key=OPENAI_API_KEY)
    response = client.chat.completions.create(
        model=model,
        messages=messages,
        max_completion_tokens=2048,
    )
    return response.choices[0].message.content
