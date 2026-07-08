# Email Triage

A local-first web app for triaging your Gmail inbox one message at a time. No cloud services required beyond the AI provider of your choice -- your emails stay on your machine.

![Python](https://img.shields.io/badge/python-3.10+-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Demo mode](https://img.shields.io/badge/demo%20mode-no%20setup%20needed-orange)

![Email Triage — triage view](docs/screenshots/triage.png)

## Why

Most email clients optimize for volume. Email Triage optimizes for *decisions*. It shows you one unread email at a time and asks: archive, label, reply, or skip? Pair it with a local LLM (Ollama) or a cloud model (OpenAI / Claude) to draft replies without leaving the flow.

## Try it in 30 seconds (no Gmail, no API key)

Demo mode ships a realistic sample inbox and a fully local AI assistant, so you can play with the whole triage loop before connecting anything:

```bash
git clone https://github.com/your-username/email-triage.git
cd email-triage
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cd backend && DEMO_MODE=1 uvicorn main:app --port 8080
```

Open [http://localhost:8080](http://localhost:8080). You'll get a seeded inbox, populated analytics, sender-reputation hints, and keyless AI drafts — nothing leaves your machine. Hit **Reset demo** any time to start over. When you're ready for real email, follow [Quick Start](#quick-start) below; demo mode turns itself off automatically once you authenticate.

## Screenshots

| Triage card with reputation hints | Discuss & draft (keyless in demo) |
|---|---|
| ![Triage](docs/screenshots/triage.png) | ![Discuss and draft](docs/screenshots/discuss.png) |

| Analytics dashboard | Settings |
|---|---|
| ![Analytics](docs/screenshots/analytics.png) | ![Settings](docs/screenshots/settings.png) |

Light theme too:

![Light theme](docs/screenshots/triage-light.png)

## Features

**Core triage**
- One-at-a-time email cards with keyboard shortcuts (A/R/L/Z/S/D)
- Archive, mark read, label, snooze, skip, or discuss with AI
- Gmail draft creation -- AI-drafted replies save directly as drafts
- Email snooze with configurable defer times (1h, 3h, tomorrow, next week)

**AI assistant**
- Three backends: Ollama (local/private), OpenAI, or Claude
- Smart reply suggestions based on email content patterns
- RAG-powered context: past email interactions inform AI suggestions
- Customizable AI personas (Default, Professional, Casual, Terse, or create your own)

**Automation**
- Email rules engine: auto-triage based on sender, subject, or body patterns
- Sender reputation scoring: auto-suggest actions based on past behavior
- Rule match and reputation banners shown on each email card

**Insights**
- Triage analytics dashboard: daily volume sparkline, action distribution, top senders
- Daily streak tracking with best-streak record
- Per-sender action history

**Customization**
- Dark and light themes
- Settings page to toggle every feature on/off
- Default model and AI persona selection
- All data stored locally in simple JSON files

**Demo mode**
- Built-in sample inbox + seeded analytics/reputation — runs with zero setup
- Keyless local AI for summaries and drafts (no API key needed)
- One-click **Reset demo** to restore the sample state
- Auto-disables once you connect a real Gmail account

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
python3 setup_auth.py
```

This opens your browser for Gmail permissions and saves `token.json`.
(Must be run from `backend/` — the client-secret path is relative.)

> **If your token later expires** (Google expires refresh tokens after 7 days
> while the OAuth app is in "Testing" status), you don't need the CLI: the app
> shows a **"Reconnect Gmail"** button that reruns the browser sign-in in place.
> To stop the 7-day expiry, set the OAuth consent screen to **In production**.

> **Security note:** `backend/client_secret.json` and `backend/token.json` are
> secrets and are gitignored — never commit them. The token grants
> **`gmail.modify`** (read, archive, label, mark read, create drafts) on your
> account, so treat `token.json` like a password. Anyone with the file can act
> on your inbox. To revoke, delete `token.json` and remove the app's access at
> [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
> The local API has **no auth** and binds to localhost only — don't expose it.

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

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `A` | Archive |
| `R` | Mark read |
| `L` | Open label picker |
| `Z` | Snooze |
| `S` | Skip |
| `D` | Open discuss & draft |
| `Esc` | Close modal/panel |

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
    main.py              # FastAPI server and routes
    config.py             # Environment config
    gmail_client.py       # Gmail API wrapper
    ai_router.py          # AI backend dispatcher
    openai_client.py      # OpenAI integration
    claude_client.py      # Anthropic Claude integration
    ollama_client.py      # Ollama (local) integration
    auth.py               # Google OAuth flow
    session_state.py      # In-memory session tracking
    email_history.py      # Local email history + RAG search
    smart_replies.py      # Pattern-based reply suggestions
    snooze.py             # Email snooze manager
    settings.py           # Persistent settings manager
    analytics.py          # Triage analytics engine
    sender_reputation.py  # Sender reputation scoring
    rules_engine.py       # Email auto-triage rules
    streaks.py            # Daily streak tracking
    personas.py           # AI persona management
    demo_data.py          # Sample inbox + seed data + keyless AI (demo mode)
    setup_auth.py         # One-time auth setup script
  frontend/
    index.html            # Single-page app
    app.js                # Frontend logic (triage, analytics, settings views)
    style.css             # Dark + light theme styles
  docs/
    screenshots/          # README screenshots
  data/                   # Local storage (gitignored)
    email_history.jsonl   # Triage history for RAG
    settings.json         # User preferences
    rules.json            # Email rules
    snoozed.json          # Snoozed emails
    streaks.json          # Streak data
    personas.json         # Custom AI personas
  .env.example            # Environment template
  requirements.txt        # Python dependencies
  run.sh / run.bat        # Startup scripts
```

## License

MIT
