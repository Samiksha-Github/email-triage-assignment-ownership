# Email Triage

A local web app for triaging Gmail one message at a time.

## Setup

### 1. Install dependencies

```bash
cd /home/sebastian/email_triage
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env — set GOOGLE_CLIENT_SECRET_PATH, ANTHROPIC_API_KEY, etc.
```

### 3. Google Cloud setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project → Enable **Gmail API**
3. OAuth consent screen → External → add your Gmail as test user
4. Credentials → Create → **OAuth client ID** → **Desktop app**
5. Download JSON → save as `client_secret.json` in `backend/`

### 4. Authenticate

```bash
cd backend
python setup_auth.py
```

This opens a browser, asks for Gmail permission, and saves `token.json`. You'll see your labels listed on success.

### 5. Run the app

```bash
cd backend
uvicorn main:app --reload --port 8000
```

Open [http://localhost:8000](http://localhost:8000)

## Actions

| Button | What it does |
|--------|-------------|
| Archive | Removes INBOX label → next card |
| Mark Read | Clears UNREAD flag, suppresses from deck this session |
| Label | Picker of your existing Gmail labels, applies chosen one |
| Discuss & Answer | Chat with Ollama (local) or Claude API to draft a reply → saves as Gmail draft |

## Notes

- No emails are ever deleted or auto-sent.
- "Mark Read" suppression resets on app restart (by design — no DB).
- Ollama default model: `qwen3:4b` (change `OLLAMA_DEFAULT_MODEL` in `.env`).
- `token.json` and `client_secret.json` are gitignored — never commit them.
