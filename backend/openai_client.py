from functools import lru_cache
from openai import OpenAI
from config import OPENAI_API_KEY, OPENAI_DEFAULT_MODEL


@lru_cache(maxsize=1)
def _client() -> OpenAI:
    return OpenAI(api_key=OPENAI_API_KEY)


def chat(messages: list[dict], model: str = None) -> str:
    model = model or OPENAI_DEFAULT_MODEL
    response = _client().chat.completions.create(
        model=model,
        messages=messages,
        max_completion_tokens=2048,
    )
    return response.choices[0].message.content
