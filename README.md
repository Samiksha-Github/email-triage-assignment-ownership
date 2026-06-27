# Email Triage

A local-first web app for triaging your Gmail inbox one message at a time. No cloud services required beyond the AI provider of your choice -- your emails stay on your machine.

![Python](https://img.shields.io/badge/python-3.10+-blue)
![License](https://img.shields.io/badge/license-MIT-green)

## Why

Most email clients optimize for volume. Email Triage optimizes for *decisions*. It shows you one unread email at a time and asks: archive, label, reply, or skip? Pair it with a local LLM (Ollama) or a cloud model (OpenAI / Claude) to draft replies without leaving the flow.

## Features

- **One-at-a-time triage** -- focus on a single email, decide, move on
- **AI-powered discussion** -- ask questions about the email, get summaries, draft replies
- **Three AI backends** -- Ollama (local/private), OpenAI, or Claude
- **Gmail draft creation** -- AI-drafted replies save directly as Gmail drafts
- **Label management** -- apply your existing Gmail labels from a quick picker
- **Dark theme** -- easy on the eyes during late-night inbox zero sessions
- **No database** -- stateless by design, resets on restart
- **No emails deleted or auto-sent** -- safe to experiment with

## Quick Start

### 1. Clone and install

```bash
git clone https://github.com/your-username/email-triage.git
cd email-triage
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### 2. Configure

```bash
cp .env.example .env
# Edit .env with your API keys
```

### 3. Google Cloud setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project and enable the **Gmail API**
3. OAuth consent screen: set to External, add your Gmail as a test user
4. Credentials: Create an **OAuth client ID** for **Desktop app**
5. Download the JSON and save it as `backend/client_secret.json`

### 4. Authenticate

```bash
cd backend
python setup_auth.py
```

This opens your browser for Gmail permissions and saves `token.json`.

### 5. Run

```bash
# From the project root:
./run.sh        # Linux/macOS
run.bat         # Windows
```

Or manually:

```bash
cd backend
uvicorn main:app --reload --port 8080
```

Open [http://localhost:8080](http://localhost:8080)

## Actions

| Button | What it does |
|--------|-------------|
| Archive | Removes from inbox, moves to next |
| Mark Read | Clears unread flag, skips for this session |
| Label | Pick from your Gmail labels |
| Skip | Move to next without changing anything |
| Discuss & Answer | Chat with AI about the email, draft a reply |

## AI Backends

| Backend | Setup | Best for |
|---------|-------|----------|
| **Ollama** | Install [Ollama](https://ollama.ai), pull a model | Privacy, offline use |
| **OpenAI** | Set `OPENAI_API_KEY` in `.env` | Quality, speed |
| **Claude** | Set `ANTHROPIC_API_KEY` in `.env` | Nuanced writing |

## Project Structure

```
email-triage/
  backend/
    main.py           # FastAPI server and routes
    config.py          # Environment config
    gmail_client.py    # Gmail API wrapper
    ai_router.py       # AI backend dispatcher
    openai_client.py   # OpenAI integration
    claude_client.py   # Anthropic Claude integration
    ollama_client.py   # Ollama (local) integration
    auth.py            # Google OAuth flow
    session_state.py   # In-memory session tracking
    setup_auth.py      # One-time auth setup script
  frontend/
    index.html         # Single-page app
    app.js             # Frontend logic
    style.css          # Dark theme styles
  .env.example         # Environment template
  requirements.txt     # Python dependencies
  run.sh / run.bat     # Startup scripts
```

## License

MIT
