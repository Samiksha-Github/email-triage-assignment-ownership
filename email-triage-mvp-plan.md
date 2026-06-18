# Email Swipe-Triage MVP — Build Plan

## Concept
A local web app that presents one Gmail message at a time as a "card." Four actions:
1. **Archive** — removes INBOX label, moves on to next card.
2. **Mark Read** — clears the unread flag only (stays in inbox), tracked in-memory so it doesn't reappear in the deck this session, moves on to next card.
3. **Sort to Label** — shows a picker of existing Gmail labels, applies the chosen one, moves on.
4. **Discuss & Answer** — opens a chat panel scoped to that email. User chats with an AI model (Ollama or Claude API, manual toggle) to figure out what to say, then the AI produces a draft reply. Draft gets saved via Gmail API as an actual Gmail draft (never auto-sent).

Stack: Python FastAPI backend, lightweight frontend (plain HTML/JS or a minimal framework — Claude Code can choose, e.g. htmx or vanilla JS + fetch, to keep it simple). Local-only for now; no deployment concerns yet, but keep config (API base URL, OAuth redirect URI) in env vars so deploying later isn't a rewrite.

## Decisions already made
- **Runs locally** on Seb's HP ZBook (Ubuntu) for now. Deploy later — not a concern for MVP, but don't hardcode `localhost` everywhere; use env vars.
- **AI backend**: both Ollama (local model) and Claude API supported, with a **manual toggle in the UI** to pick which one handles a given "Discuss" session. No auto-fallback logic needed for MVP — that's a nice-to-have later.
- **Gmail access**: Seb sets up his **own Google Cloud OAuth client** (Desktop app or Web app credentials). Full control over scopes and consent screen, avoids the "Google blocks built-in connector write scopes" issues that have hit Claude's own Gmail connector.
- **Stack**: Python FastAPI backend. Frontend kept simple/lightweight — no Next.js/Supabase for MVP (that's the Framd stack, deliberately not reused here to keep this fast to build).
- **MVP scope for the 4 actions**: ALL FOUR must be functionally real, not stubs:
  - Archive → real Gmail API call.
  - Mark Read → real Gmail API call.
  - Sort to Label → real Gmail API call, but picker only shows **existing** Gmail labels (no "create new label" flow yet — that's v2).
  - Discuss & Answer → real chat round-trip with chosen model, real Gmail draft creation via API.

## Required Google Cloud / OAuth scopes
Seb needs to enable the Gmail API in a Google Cloud project and request these scopes:
- `https://www.googleapis.com/auth/gmail.readonly` — read messages/threads.
- `https://www.googleapis.com/auth/gmail.modify` — archive (remove INBOX label), mark read (remove UNREAD label), apply existing labels. (`gmail.modify` does NOT allow permanent delete or send — good for a "no delete" guarantee.)
- `https://www.googleapis.com/auth/gmail.compose` — create drafts (covers draft creation without needing full `gmail.modify`-level send access; combine with modify above for the label/archive/read actions).

Note: `gmail.modify` technically permits permanent deletion of messages via `messages.delete`, but the app will simply never call that endpoint. Worth Seb double-checking the scope docs if he wants to be extra sure, but the app code itself just won't expose a delete path — by omission, not by scope restriction. Flag this as a known limitation, not a hard guarantee enforced by Google.

OAuth client type: "Desktop app" is simplest for a local-only Python app (no redirect URI server complexity) — Claude Code should confirm this works cleanly with `google-auth-oauthlib`'s local server flow.

## Suggested architecture

```
email-triage/
├── backend/
│   ├── main.py                # FastAPI app, routes
│   ├── gmail_client.py        # Gmail API wrapper: list, get, archive, mark_read, label, create_draft
│   ├── session_state.py       # In-memory set() of message IDs marked-read this session (no DB)
│   ├── ai_router.py           # Toggle logic: routes "discuss" requests to Ollama or Claude API
│   ├── ollama_client.py       # Thin wrapper around local Ollama HTTP API
│   ├── claude_client.py       # Thin wrapper around Anthropic API
│   ├── auth.py                # OAuth flow, token storage/refresh (local file, e.g. token.json — gitignored)
│   └── config.py              # env vars: GOOGLE_CLIENT_SECRET_PATH, ANTHROPIC_API_KEY, OLLAMA_HOST, etc.
├── frontend/
│   ├── index.html
│   ├── app.js                 # Card rendering, swipe/button handling, fetch calls to backend
│   └── style.css
├── .env.example
├── requirements.txt
└── README.md
```

### Backend endpoints (suggested)
- `GET /auth/start` → kicks off OAuth flow (or run as one-time CLI setup script instead — simpler for local MVP, avoid building a web OAuth dance if a CLI script can just produce `token.json` once).
- `GET /messages/next` → queries Gmail with `is:unread`, newest first, skips any IDs in the session's "marked read" set, returns the next message (id, subject, sender, snippet/body, existing labels).
- `POST /messages/{id}/archive`
- `POST /messages/{id}/mark-read`
- `GET /labels` → list existing Gmail labels (for the sort picker).
- `POST /messages/{id}/label` → body: `{label_id}`.
- `POST /messages/{id}/discuss` → body: `{message: str, model: "ollama" | "claude", history: [...]}` → returns AI text response. Used conversationally before drafting.
- `POST /messages/{id}/draft` → body: `{body: str}` → creates an actual Gmail draft on that thread via the API, returns draft id/link.

### Frontend flow
1. Load next card (`GET /messages/next`), show sender/subject/body snippet.
2. Four buttons (or swipe gestures mapped to the same actions — buttons are enough for MVP, swipe gestures are a nice v2 polish, not required for "functional").
3. Discuss button opens a side panel/modal with a chat box + model toggle (Ollama/Claude radio or dropdown). Chat messages hit `/messages/{id}/discuss`. A "Save as Draft" button in that panel hits `/messages/{id}/draft` with the latest AI-suggested text (editable textarea before saving).
4. After any action, fetch next card.

## Decisions locked (previously open questions)
1. **Mark Read behavior**: Mark Read clears the UNREAD label only (message stays in inbox), but the app should track which message IDs were "marked read" *during the current session* (in-memory, e.g. a Python `set()` on the backend — not a DB) so they don't reappear in the deck until the app restarts. No persistence across restarts needed for MVP.
2. **Ollama default model**: `qwen3:4b` — already pulled on Seb's ZBook. Reference this as the default in `config.py` / `.env.example`, but keep it a config value, not hardcoded, so swapping models later is a one-line change.
3. **Message ordering/filtering**: Deck pulls **unread mail only**, **newest first**. Gmail query: `is:unread` (via the Gmail API's `q` parameter on `users.messages.list`), sorted by internal date descending (Gmail's default list order for this query is already newest-first, so no extra client-side sort should be needed — verify this assumption when building).
4. **Local state tracking**: No local DB for MVP. The only in-memory state is the "marked read this session" ID set from point 1. Each `/messages/next` call re-queries Gmail's `is:unread` directly otherwise. Full restart = fully fresh state (session-marked-read set resets too, which is fine for MVP).

## Explicit non-goals for MVP (defer to v2)
- No delete action.
- No new-label creation.
- No deployment/auth-for-multiple-users — single-user, local token file only.
- No swipe gesture physics — simple buttons are fine.
- No auto-fallback between Ollama/Claude — manual toggle only.
- No persistent chat history across app restarts.
- No local DB / persistent processed-state across restarts.
- No AI-driven action/label suggestions (see v2 below) — MVP requires manual action choice and manual label selection every time.

## v2 roadmap (not part of MVP, just notes for later)
- **AI action+label auto-suggestion**: when a card loads, have the chosen model (Ollama or Claude, same toggle) look at the subject/sender/body snippet plus the list of existing labels, and suggest the **entire next action**, not just a label. Response shape: `{action: "archive" | "skip" | "label" | "discuss", label_id?: str, confidence: float, reasoning: str}`. The UI pre-fills/highlights this suggestion on card load; the user does a single confirm tap if it's right (this is the "check if true" speedup), or overrides with any of the manual buttons if it's wrong. Endpoint: `GET /messages/{id}/suggest`. This is additive — it doesn't change the underlying `/archive`, `/mark-read` (skip), `/label`, or `/discuss` endpoints, it just sits in front of them suggesting which one to call. Lazy/on-demand suggestion (rather than blocking card load) is worth considering if Ollama latency is an issue.
- **Taxonomy note for the suggester (and for Seb)**: not every email needs a label. Casual/personal correspondence (e.g. a friend's text-turned-email) is a legitimate "skip/archive, no label" outcome — the suggester should be allowed to say "skip" or "archive, no label" rather than being forced to always pick from the 10 label list. Forcing every message into a substantive label just to satisfy a "fully labelled inbox" goal would add friction for exactly the kind of mail that doesn't matter long-term. Mark Read (renamed conceptually to "Skip/Seen" in v2 framing) stays a first-class, fast, no-decision action precisely for this case.
- **Label taxonomy evolution (decide later, not now)**: current 10 labels are already well-scoped (covers urgent action, career incl. Employer sub-label, money, School, security, travel, events, history-worth-keeping, random/orders). Don't add categories speculatively — add a sub-label (mirroring the "11 - Employer" pattern under "2 - Career") only once a specific recurring thread is clearly being under-served by the flat structure (e.g. a "Formula Electric" sub-label under Career, or a "Taxes" sub-label under Money, if those start generating enough volume to want isolated). If personal/friend correspondence starts being something Seb wants to re-find later (not just "seen once"), consider splitting "8 - Random + orders" into separate "Orders/receipts" and "Personal" labels — but only reactively, once that need is felt, not preemptively.
- Swipe gesture support (mobile-friendly) instead of/alongside buttons.
- New label creation from within the picker.
- Auto-fallback between Ollama and Claude (e.g. if Ollama's not running, fall back automatically rather than just erroring).
- Persistent local DB: session-read-state survives restarts, plus a history/audit log of actions taken (useful for "undo" later), and potentially logging suggestion-accept-vs-override rates to gauge how good the suggester actually is over time.
- Real delete action, if ever wanted — would need explicit, separate confirmation UX given the stakes.
- Multi-account support.
- Deployment (Vercel or similar) with proper per-user auth — would likely mean revisiting the "own OAuth client" approach for a verified app, since Google's consent screen gets stricter for multi-user apps with sensitive scopes.

## Suggested build order (for Claude Code)
1. One-time OAuth setup script → produces `token.json`. Verify with a simple `list labels` call.
2. `gmail_client.py` with archive/mark-read/label/list-labels/get-next-message (`is:unread`, newest-first) functions. Test each via a quick script or FastAPI docs (`/docs` Swagger UI).
3. `session_state.py` — trivial in-memory set, wired into `/messages/next` to skip already-marked-read IDs for this run.
4. FastAPI routes wrapping those functions.
5. Bare-bones frontend: fetch + render one card, wire up 3 of the 4 buttons (archive/read/label).
6. Add Ollama client (simple — local HTTP POST to `/api/generate` or `/api/chat`, default model `qwen3:4b`) and Claude client (Anthropic SDK).
7. Add discuss panel + manual toggle + draft creation endpoint.
8. Polish: error handling when Ollama isn't running, loading states, "no more unread messages" end state.
