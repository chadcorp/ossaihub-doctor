import respx
from openai import OpenAI


@respx.mock
def test_answer():
    assert OpenAI() is not None
