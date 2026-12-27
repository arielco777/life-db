# Life DB 1.4.0

**This update adds Ask, a companion that answers questions about your own data.** It runs entirely on your computer through Ollama. Nothing is sent to the internet. Life DB makes a backup before it updates your data.

- **Ask:** the new **Ask** page answers questions like "How's my sleep been?", "What changed this summer?", "What makes my mood better?", "Am I on track with my goals?" or "Where did my money go last month?". Every answer shows the numbers it's based on, and each [1] links to the page it comes from. If an answer has numbers that aren't in its sources, a note under it says so. Chats are saved on your computer, and you can delete them.
- **Getting started:** install Ollama from ollama.com and start it. Then, in **Settings → AI**, turn on the companion and download a model. **qwen2.5:7b** gives the best answers and needs 16 GB of memory. **ministral-3:3b** is lighter, for 8 GB, but makes more mistakes. Answers come from a small model and can be wrong, so check them against *Based on*.
- **Your journal stays private by default:** the companion can't read your journal until you allow it in **Settings → AI**. Even then, any entry marked **Keep from companion** is never read. If you delete an entry or mark it later, its excerpts are removed from saved chats.
- **Export:** a full export now includes your saved chats. Exports from earlier versions still import.
