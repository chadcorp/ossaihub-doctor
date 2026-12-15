from openai import OpenAI

client = OpenAI()


def transcribe(path: str) -> str:
    with open(path, "rb") as f:
        return client.audio.transcriptions.create(model="whisper-1", file=f).text
