import os
import anthropic
from openai import OpenAI

openai_client = OpenAI()
claude = anthropic.Anthropic()


def answer(question: str) -> str:
    resp = openai_client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": question}],
    )
    return resp.choices[0].message.content


def second_opinion(question: str) -> str:
    msg = claude.messages.create(
        model="claude-3-5-sonnet-20241022",
        max_tokens=1024,
        temperature=0.2,
        messages=[{"role": "user", "content": question}],
    )
    return msg.content[0].text
