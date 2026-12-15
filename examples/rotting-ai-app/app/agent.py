from langchain_community.utilities import SQLDatabase
from langchain_community.agent_toolkits import create_sql_agent
from langgraph.prebuilt import create_react_agent

db = SQLDatabase.from_uri("postgresql://app@db/prod")
sql_agent = create_sql_agent(llm=None, db=db)
