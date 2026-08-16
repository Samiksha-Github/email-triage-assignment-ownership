# Email Triage

Email Triage is a local-first Gmail workspace that turns an inbox into a short series
of decisions. It shows one message at a time, recommends what to do with it, and can
prepare a reply—but you approve every label, archive, snooze, and draft.

[![CI](https://github.com/seb-krols/email_triage/actions/workflows/ci.yml/badge.svg)](https://github.com/seb-krols/email_triage/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
[![MIT License](https://img.shields.io/badge/license-MIT-2f855a.svg)](LICENSE)

![Email Triage interface](docs/screenshots/triage-queue-and-suggest.png)

## The idea

Email creates pressure partly because every visit asks you to scan a long list,
remember context, decide what matters, and write replies from scratch. This project
reduces that cognitive load without replacing your judgment.

The app narrows the job to one email and one decision. AI supplies a concrete action,
an exact Gmail label, or a useful first draft. You remain the final authority. This is
the project's human-in-the-loop boundary: automation prepares; the person decides.

That boundary is deliberate:

- **No autonomous sending.** Replies are saved as Gmail drafts for review.
- **No invisible filing.** Suggestions wait for explicit approval.
- **No lock-in.** Your mail and labels remain in Gmail; local app state uses readable
  JSON and JSONL files.
- **No black-box training requirement.** An editable [`LABEL_GUIDE.md`](LABEL_GUIDE.md)
  explains your taxonomy to the model, while past decisions improve context.

The result is less inbox friction, not less control.

## What a triage session looks like

1. The app opens the newest message in the selected queue.
2. AI recommends an action and explains the recommendation.
3. You accept it, choose a numbered label, archive, snooze, skip, or discuss the
   message.
4. When a reply is needed, the assistant prepares a draft that you can edit before
   saving it to Gmail.
5. The next message appears immediately. Recent decisions remain undoable.

A first-run guide explains these controls inside the app. Reopen it at any time with
the **Guide** button in the header; press `?` for the shortcut reference.

## Highlights

- **Label-first filing:** applying a label marks the message read and removes it from
  the inbox in one Gmail API operation; hold `Shift` to preserve its unread state.
- **Concrete AI suggestions:** the model recommends an action and an exact Gmail
  label using an editable taxonomy in [`LABEL_GUIDE.md`](LABEL_GUIDE.md).
- **Fast keyboard workflow:** numbered Gmail labels map directly to keys `1` through
  `9`; use `Shift+1` through `Shift+9` to file while keeping unread.
- **Two queue modes:** focus on unread Primary mail, or switch to **All inbox** to
  work through read and unread messages from newest to oldest.
- **Safe drafting:** discuss a message with Ollama, OpenAI, or Claude, edit the
  proposed reply, and save it as a Gmail draft. The app never sends it.
- **Local memory and analytics:** action history, sender patterns, rules, streaks,
  snoozes, settings, and an append-only audit log live in local JSON/JSONL files.
- **Reversible decisions:** undo restores the inbox and the message's original
  read/unread state.
- **Zero-credential demo:** a seeded inbox and deterministic local assistant exercise
  the complete UI without Gmail or an AI key.
- **Guided first run:** a six-step in-app tour introduces the workflow and remains
  available from the header whenever someone needs a refresher.

## Try it safely in demo mode

Demo mode needs no Gmail account, OAuth credential, or AI key. It provides a sample
inbox and local deterministic AI responses, so this is the best way to understand the
workflow before granting Gmail access.

### Requirements

- Python 3.11 or newer
- Git
- A current desktop browser

Node.js is not required to run the app.

### 1. Download and create an environment

```bash
git clone https://github.com/seb-krols/email_triage.git
cd email_triage
python -m venv .venv
```

### 2. Activate it and install dependencies

Linux or macOS:

```bash
source .venv/bin/activate
pip install -r requirements.txt
```

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 3. Start the app

```bash
# Linux / macOS
./run.sh
```

```powershell
# Windows
.\run.bat
```

Open [http://localhost:8080](http://localhost:8080). With no OAuth token present,
Email Triage starts in demo mode automatically. Use **Reset demo** whenever you want
to restore the sample inbox.

## Screenshots

| Triage and AI recommendation | Discuss and draft |
| --- | --- |
| ![Triage view](docs/screenshots/triage.png) | ![Discuss and draft view](docs/screenshots/discuss.png) |

| Analytics | Settings |
| --- | --- |
| ![Analytics dashboard](docs/screenshots/analytics.png) | ![Settings view](docs/screenshots/settings.png) |

## Connect your Gmail account

Complete the demo first, then use these steps to switch the same local installation
to your inbox. Google requires your own OAuth client because the project does not run
a hosted service or collect user credentials.

### 1. Create Google credentials

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/).
2. Enable the **Gmail API**.
3. Configure the OAuth consent screen. For a personal installation, **External** in
   testing mode is sufficient; add the Gmail account you will triage as a test user.
4. Create an OAuth client ID for a **Desktop app**.
5. Download the credential file as `backend/client_secret.json`.

The expected path is:

```text
email_triage/
└── backend/
    └── client_secret.json
```

### 2. Authenticate

With the virtual environment active, run this from the repository root:

```bash
cd backend
python setup_auth.py
```

Choose the test account and approve the requested Gmail permissions. The browser-based
OAuth flow writes `backend/token.json`; the launcher will detect it and start in live
Gmail mode from then on.

Both credential files are ignored by Git and must be treated like passwords. Never
attach them to an issue, commit, screenshot, or release archive.

### 3. Configure an AI backend

The triage controls work without a cloud AI provider. To receive AI recommendations
and draft help against your real inbox, copy `.env.example` to `.env` and configure
one provider:

```bash
cp .env.example .env
```

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

| Backend | Configuration | Notes |
| --- | --- | --- |
| Ollama | `OLLAMA_HOST`, `OLLAMA_DEFAULT_MODEL` | Local inference; install [Ollama](https://ollama.com/) and pull the configured model |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_DEFAULT_MODEL` | Cloud inference |
| Claude | `ANTHROPIC_API_KEY`, `CLAUDE_DEFAULT_MODEL` | Cloud inference |

The UI checks provider availability and disables choices that are not configured.
When a cloud provider is selected, the relevant email content is sent to that
provider for the requested recommendation or discussion.

### 4. Explain your labels to the assistant

Email Triage reads your Gmail labels automatically. Number top-level labels `1 -` to
`9 -` to make them available as matching keyboard shortcuts, then edit
[`LABEL_GUIDE.md`](LABEL_GUIDE.md) so each label has a short, unambiguous purpose.
Those descriptions are included in the AI classification context.

### 5. Start your normal workflow

Return to the repository root and use `./run.sh` or `.\run.bat`. The default queue
shows unread Primary mail. Enable **All inbox** to include read messages and other
inbox categories, newest first.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `1`–`9` | File using the matching numbered Gmail label |
| `Shift` + label | File and archive while preserving the message's unread state |
| `Enter` | Accept the current AI suggestion |
| `A` | Archive without adding a label |
| `R` | Mark read |
| `L` | Search all Gmail labels |
| `Z` | Snooze |
| `S` | Skip for this session |
| `D` | Discuss and draft |
| `U` | Undo the latest action |
| `?` | Show shortcut help |
| `Esc` | Close the active panel or dialog |

## How it works

```text
Browser UI
   │
   ▼
FastAPI application ───── Gmail API
   │                        labels, messages, drafts
   ├── AI router ───────── Ollama / OpenAI / Claude
   │
   └── local data/ ─────── history, audit log, rules, settings, snoozes
```

The frontend is a small dependency-free JavaScript application served by FastAPI.
The backend uses the Gmail API for message mutations and routes AI requests through a
single provider abstraction. Similar past decisions and the user-maintained label
guide are supplied as context for recommendations.

## Local data and privacy

- Gmail OAuth credentials, `.env`, and the entire `data/` directory are ignored by
  Git.
- Ollama keeps model inference local. When OpenAI or Claude is selected, relevant
  email content is sent to that provider for the requested suggestion or discussion.
- The API has no application-level authentication because it is designed for one
  user on localhost. Do not expose port `8080` to a public network.
- The OAuth token can modify mail and create drafts. Revoke it from your
  [Google Account permissions](https://myaccount.google.com/permissions) if it is
  ever exposed.

See [SECURITY.md](SECURITY.md) for the complete disclosure and reporting policy.

## Common setup problems

### The app starts in demo mode after I configured Gmail

Confirm that `backend/token.json` exists. If only `client_secret.json` is present,
run `python setup_auth.py` from the `backend` directory and finish the browser flow.

### Google says the app is not verified or access is blocked

Confirm that the account you selected is listed as a test user on the OAuth consent
screen. Personal testing-mode apps do not need public verification for listed users.

### An AI provider is disabled in the header

Check its value in `.env`, restart the app, and—for Ollama—confirm the local Ollama
service is running and the configured model has been pulled. Demo mode deliberately
uses its own keyless assistant.

### Port 8080 is already in use

Stop the other process using that port, then rerun the launcher. The frontend and API
are served together, so only one local server is required.

### I want to reconnect or revoke Gmail access

Delete `backend/token.json` and authenticate again. To revoke the grant completely,
remove Email Triage from your [Google Account permissions](https://myaccount.google.com/permissions).

## Repository structure

```text
email_triage/
├── backend/                 FastAPI routes, Gmail integration, AI routing
├── frontend/                Dependency-free HTML, CSS, and JavaScript UI
├── tests/                   Unit tests for deterministic application logic
├── docs/
│   ├── product.md           Product goals and design principles
│   └── screenshots/         README and release screenshots
├── LABEL_GUIDE.md           Editable Gmail label taxonomy for AI context
├── CHANGELOG.md             User-facing release history
├── requirements.txt         Runtime dependencies
├── requirements-dev.txt     Test and development dependencies
├── run.bat                  Windows launcher
└── run.sh                   Linux/macOS launcher
```

Runtime state is created under `data/` and is intentionally not part of the
repository.

## Development

```bash
pip install -r requirements.txt -r requirements-dev.txt
pytest
python -m compileall -q backend
node --check frontend/app.js
```

The GitHub Actions workflow runs the same checks on Python 3.11 and 3.12.

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Project and attribution

Email Triage is an independent open-source project created and maintained by
[seb-krols](https://github.com/seb-krols). If the workflow helps you, a GitHub star,
bug report, or focused contribution helps other people discover and trust the project.

## License

Released under the [MIT License](LICENSE).
