from langchain.chat_models import ChatOpenAI
from qdrant_client import QdrantClient

llm = ChatOpenAI(model="gpt-3.5-turbo")
qdrant = QdrantClient(url="http://localhost:6333")


def retrieve(vector):
    return qdrant.search(collection_name="docs", query_vector=vector, limit=5)
