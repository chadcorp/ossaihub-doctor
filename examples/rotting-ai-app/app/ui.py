import gradio as gr
from app.chat import answer

demo = gr.ChatInterface(lambda m, h: answer(m))
demo.launch(share=True)
