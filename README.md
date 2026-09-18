# Email Triage

Email Triage is a local-first Gmail workspace that turns an inbox into a short series
of decisions. It shows one message at a time, recommends what to do with it, and can
prepare a reply—but you approve every label, archive, snooze, and draft.

[![CI](https://github.com/seb-krols/email_triage/actions/workflows/ci.yml/badge.svg)](https://github.com/seb-krols/email_triage/actions/workflows/ci.yml)
![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
[![MIT License](https://img.shields.io/badge/license-MIT-2f855a.svg)](LICENSE)

![Email Triage: the email on the left, every decision on the right](docs/screenshots/triage-queue-and-suggest.png)

## Quick start (demo mode, two minutes)

Demo mode needs no Gmail account, OAuth credential, or AI key. It runs a sample inbox
and a local, deterministic assistant, so you can try the whole workflow before
granting Gmail access.

You need Python 3.10 or newer (3.11+ recommended, see [Python version](#python-version)),
Git, and a current desktop browser. Node.js is not required.

```bash
git clone https://github.com/seb-krols/email_triage.git
cd email_triage
python -m venv .venv
```

```bash
# Linux / macOS
source .venv/bin/activate
pip install -r requirements.txt
./run.sh
```

```powershell
# Windows PowerShell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
.\run.bat
```

Open [http://localhost:8080](http://localhost:8080). With no OAuth token present, the
app starts in demo mode automatically. **Reset demo** restores the sample inbox at any
time. Stop the server with `Ctrl+C`, or `./stop.sh` / `.\stop.bat` from another terminal.

When you're ready for your own inbox, follow [Connect your Gmail account](#connect-your-gmail-account).

## The idea

Email creates pressure partly because every visit asks you to scan a long list,
remember context, decide what matters, and write replies from scratch. This project
reduces that cognitive load without replacing your judgment.

The app narrows the job to one email and one decision. AI supplies a concrete action,
an exact Gmail label, or a useful first draft. You remain the final authority. This is
the project's human-in-the-loop boundary: automation prepares; the person decides.

- **No autonomous sending.** Replies are saved as Gmail drafts for review.
- **No invisible filing.** Suggestions wait for explicit approval.
- **Nothing is final.** Every decision in a session can be undone, in any order.
- **No lock-in.** Your mail and labels stay in Gmail; local app state uses readable
  JSON and JSONL files.
- **No black-box training.** An editable label guide explains your taxonomy to the
  model in plain English, while past decisions improve context.

## What a triage session looks like

1. The newest message in the selected queue opens, with its AI recommendation.
2. You accept it with `Enter`, file it with `1`–`9`, archive, snooze, skip, or discuss.
3. The next message appears **immediately**. The Gmail change is saved in the
   background, and the next two messages and their suggestions are already loaded.
4. When a reply is needed, the assistant prepares a draft you edit before saving it
   to Gmail.
5. Made a wrong call? `U` undoes the latest decision; **History** (`H`) lists every
   decision this session and undoes any of them.

A first-run bar offers a short tour. Reopen it any time with **Guide**; press `?` for
the shortcut reference.

## Highlights

- **Label-first filing.** Applying a label marks the message read and removes it from
  the inbox in one Gmail operation; hold `Shift` to keep it unread.
- **Concrete AI suggestions.** The model recommends an action and an exact Gmail label
  using your own taxonomy, described in plain English in a label guide you control.
- **Fast keyboard workflow.** Numbered Gmail labels map to keys `1`–`9`.
- **History with full undo.** Every decision is listed with its time; undo restores
  the inbox and the message's original read/unread state, even for older decisions.
- **Stuck-key protection.** Holding a key never repeats an action. If a key sticks,
  never releases, or chatters, shortcuts pause, the app shows which key, and one click
  undoes whatever the key already did. See [Keyboard safety](#keyboard-safety).
- **Tracker blocking.** Remote images and other remote content in emails are blocked
  until you click **Load images**, so senders can't tell you opened a message.
- **Two queue modes.** Focus on unread Primary mail, or switch to **All inbox** to work
  through read and unread messages newest first. The choice is remembered.
- **Safe drafting.** Discuss a message with Ollama, OpenAI, or Claude, edit the proposed
  reply, and save it as a Gmail draft. The app never sends it.
- **Local memory and analytics.** Action history, sender patterns, rules, streaks,
  snoozes, settings, and an append-only audit log live in local JSON/JSONL files.

## Screenshots

| Narrow screens | Discuss and draft |
| --- | --- |
| ![Single-column triage layout](docs/screenshots/triage.png) | ![Discuss and draft view](docs/screenshots/discuss.png) |

| Analytics | Settings |
| --- | --- |
| ![Analytics dashboard](docs/screenshots/analytics.png) | ![Settings view](docs/screenshots/settings.png) |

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
| `U` | Undo the latest decision |
| `H` | Open History to undo any earlier decision |
| `?` | Show shortcut help |
| `Esc` | Close the active panel or dialog |

### Keyboard safety

Shortcuts change real mail, so a faulty keyboard shouldn't be able to empty your
inbox. The app watches for hardware that misbehaves:

| What happens | What the app does |
| --- | --- |
| A key is held down | Auto-repeat is ignored; one press is one decision |
| A key registers twice within 120 ms | The second press is dropped |
| A key is held past ~0.65 s, or presses again without releasing | Shortcuts pause |
| A key fires 3 times in 350 ms, or 5 times in a row without a pause | Shortcuts pause |
| A key press lands within 200 ms of a new email appearing | Ignored; nobody reads that fast |

While paused, a red bar names the key, the mouse keeps working, and **Undo those
decisions** reverses whatever that key did in the last few seconds. Shortcuts switch
back on once the key has been released and quiet for 1.5 s. If it happens three times
in a row, they stay off until you click **Turn shortcuts back on**.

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

### 2. Authenticate

With the virtual environment active, run this from the repository root:

```bash
cd backend
python setup_auth.py
```

Choose the test account and approve the requested permissions (read and modify mail,
create drafts). The browser flow writes `backend/token.json`; the launcher detects it
and starts in live Gmail mode from then on.

Both credential files are ignored by Git and must be treated like passwords. Never
attach them to an issue, commit, screenshot, or release archive.

### 3. Configure an AI backend

The triage controls work without a cloud AI provider. To receive AI recommendations
and draft help against your real inbox, copy `.env.example` to `.env` (`Copy-Item` on
Windows) and configure one provider:

| Backend | Configuration | Notes |
| --- | --- | --- |
| Ollama | `OLLAMA_HOST`, `OLLAMA_DEFAULT_MODEL` | Local inference; install [Ollama](https://ollama.com/) and pull the configured model |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_DEFAULT_MODEL` | Cloud inference |
| Claude | `ANTHROPIC_API_KEY`, `CLAUDE_DEFAULT_MODEL` | Cloud inference |

The header disables providers that are not configured. When a cloud provider is
selected, the relevant email content is sent to that provider for the requested
recommendation or discussion.

### 4. Explain your labels to the assistant

Email Triage reads your Gmail labels automatically. Number top-level labels `1 -` to
`9 -` to make them available as matching keyboard shortcuts, then describe what belongs
in each one. Those descriptions go into the AI classification context, and they are the
single biggest lever on suggestion quality.

[`LABEL_GUIDE.md`](LABEL_GUIDE.md) ships as a generic example. Copy it and edit the copy:

```bash
cp LABEL_GUIDE.md LABEL_GUIDE.local.md
```

The app prefers `LABEL_GUIDE.local.md` when it exists, and that file is Git-ignored — so
your real taxonomy (which says a lot about your life) never lands in a public repo.

### 5. Start your normal workflow

Run `./run.sh` or `.\run.bat` from the repository root. The default queue shows unread
Primary mail; enable **All inbox** to include read messages and other categories.

**One-click launch on Windows:** right-click `run.bat` → **Send to → Desktop (create
shortcut)**. The shortcut can be renamed, given an icon (**Properties → Change Icon**),
and pinned to the taskbar or Start.

## How it works

```text
Browser UI ── optimistic decisions, 2-deep look-ahead, stuck-key guard
   │
   ▼
FastAPI application ───── Gmail API (one connection per worker thread)
   │                        labels, messages, drafts
   ├── AI router ───────── Ollama / OpenAI / Claude
   │
   └── local data/ ─────── history, audit log, rules, settings, snoozes
```

The frontend is a dependency-free JavaScript application served by FastAPI. The
backend pages the Gmail queue once per session and walks it in memory, runs each Gmail
request on its worker thread's own connection, and routes AI requests through a
single provider abstraction. Similar past decisions and the user-maintained label
guide are supplied as context for recommendations.

## Local data and privacy

- Gmail OAuth credentials, `.env`, and the entire `data/` directory are ignored by Git.
- Remote content in email HTML is blocked by default (Settings → **Block remote
  images**). Scripts in email HTML never run.
- Ollama keeps model inference local. When OpenAI or Claude is selected, relevant email
  content is sent to that provider for the requested suggestion or discussion.
- The API has no application-level authentication because it is designed for one user
  on localhost. Do not expose port `8080` to a public network.
- The OAuth token can modify mail and create drafts. Revoke it from your
  [Google Account permissions](https://myaccount.google.com/permissions) if it is ever
  exposed.

See [SECURITY.md](SECURITY.md) for the complete disclosure and reporting policy.

## Common setup problems

### The app starts in demo mode after I configured Gmail

Confirm that `backend/token.json` exists. If only `client_secret.json` is present, run
`python setup_auth.py` from the `backend` directory and finish the browser flow.

### Google says the app is not verified or access is blocked

Confirm that the account you selected is listed as a test user on the OAuth consent
screen. Personal testing-mode apps do not need public verification for listed users.

### An AI provider is disabled in the header

Check its value in `.env`, restart the app, and—for Ollama—confirm the service is
running and the configured model has been pulled. Demo mode uses its own keyless
assistant.

### A decision shows "Didn't go through" in History

Gmail rejected or never received the change, so the email is still in your inbox and
will come around again in the queue. Check your connection; if every change fails,
reconnect Gmail from the prompt the app shows.

### Port 8080 is already in use

Run `./stop.sh` or `.\stop.bat`, then start the app again. The frontend and API are
served together, so only one local server is required.

### The page looks half-updated after pulling changes

Restart the server. The app tells browsers to revalidate its files, so a normal reload
picks up the new version.

### I want to reconnect or revoke Gmail access

Delete `backend/token.json` and authenticate again. To revoke the grant completely,
remove Email Triage from your [Google Account permissions](https://myaccount.google.com/permissions).

### Python version

Python 3.10 works and is tested, but Google's client libraries stop supporting 3.10 in
new releases after **2026-10-04**. To move an existing install to a newer Python,
install it from [python.org](https://www.python.org/downloads/), then recreate the
environment:

```powershell
Rename-Item .venv .venv-old
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Your `data/` directory and `backend/token.json` are unaffected. Delete `.venv-old`
once the app runs.

## Repository structure

```text
email_triage/
├── backend/                 FastAPI routes, Gmail integration, AI routing
├── frontend/                Dependency-free HTML, CSS, and JavaScript UI
├── tests/                   Unit and API tests (run against an isolated demo inbox)
├── docs/
│   ├── product.md           Product goals and design principles
│   └── screenshots/         README screenshots
├── data/                    Local runtime state (created on first run, Git-ignored)
├── .github/workflows/       CI: tests on Python 3.10–3.12, backend compile, JS syntax
├── LABEL_GUIDE.md           Example label taxonomy (copy to LABEL_GUIDE.local.md)
├── CHANGELOG.md             User-facing release history
├── requirements.txt         Runtime dependencies
├── requirements-dev.txt     Test and development dependencies
├── run.bat / stop.bat       Start and stop on Windows
└── run.sh / stop.sh         Start and stop on Linux/macOS
```

## Development

```bash
pip install -r requirements.txt -r requirements-dev.txt
pytest
python -m compileall -q backend
node --check frontend/app.js
```

Tests point every data file at a temporary directory, so running them never touches
your real `data/`. The GitHub Actions workflow runs the same checks on Python 3.10,
3.11, and 3.12.

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Project and attribution

Email Triage is an independent open-source project created and maintained by
[seb-krols](https://github.com/seb-krols). If the workflow helps you, a GitHub star,
bug report, or focused contribution helps other people discover and trust the project.

## License

Released under the [MIT License](LICENSE).
