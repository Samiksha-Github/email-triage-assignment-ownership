# FABLE.md — Project Audit: Bugs, Issues, and Improvement Plan

Audit of the Email Triage app (FastAPI backend + vanilla JS frontend, JSONL local storage, demo mode).
No code has been changed — this is the findings + fix plan only.

---

## 1. Bugs (highest impact first)

### done — 1.1 Snoozed emails never come back during a session — **critical logic bug**
- **Where:** `backend/main.py` (`snooze_message`), `backend/session_state.py`, `backend/gmail_client.py` (`get_next_unread`)
- **Problem:** `POST /messages/{id}/snooze` calls `session_state.mark_seen(message_id)`. The next-message query skips `seen_ids | snoozed_ids`. When the snooze expires, the id leaves the snoozed set but is **still in the seen set**, so the email stays hidden until the server restarts. Snooze effectively behaves like "skip forever (this session)".
- **Fix:** Don't `mark_seen` on snooze (the snoozed set already hides it), or add a wake-up pass that calls `unmark_seen` for due snoozes (e.g., inside `/messages/next` call `snooze.get_due_snoozes()` and unmark each). Also actually surface due snoozes to the user (see UX §3.6).

### done — 1.2 Undo is broken in demo mode — **crashes / hangs**
- **Where:** `backend/gmail_client.py` — `unarchive_message`, `mark_unread`, `remove_label` (and `cancel_snooze` path is fine)
- **Problem:** The "do" functions (`archive_message`, `mark_read`, `apply_label`, `create_draft`) all guard with `if DEMO_MODE: return`, but the corresponding **undo functions have no demo guard**. Undoing an archive/mark-read/label in demo mode calls the real Gmail API → triggers `get_credentials()` → tries to launch an interactive OAuth browser flow from inside a request handler → the request hangs or 500s.
- **Fix:** Add the same `if DEMO_MODE: return` guard to `unarchive_message`, `mark_unread`, and `remove_label`.

### done — 1.3 Keyboard shortcuts still act on the previous email after "Inbox clear"
- **Where:** `frontend/app.js` — `renderMessageData` / `renderEmpty`, keydown handler
- **Problem:** When `/messages/next` returns `done: true`, `renderEmpty()` is shown but `currentMessage` is **not cleared** — it still holds the last triaged email. The keydown handler only checks `!currentMessage`, so pressing `A`/`R`/`Space` on the empty screen re-archives / re-actions the previous email (duplicating history records and skewing analytics/reputation).
- **Fix:** Set `currentMessage = null` in `renderEmpty()` (or at the top of `renderMessageData` when `data.done`).

### done — 1.4 Prefetch race can show a stale or duplicate email
- **Where:** `frontend/app.js` — `prefetchNext`, `advanceCard`
- **Problem:** `prefetchNext` is async with no generation/sequence token. Flow: email A displayed → prefetch(B) in flight → user acts fast, `advanceCard()` falls back to `loadNextCard()` (which sets `prefetch = null`) → the *old* prefetch promise then resolves and repopulates `prefetch` with an email that may be the one currently on screen (it excluded A, not the new current). Next action shows the same email twice, or an already-triaged one.
- **Fix:** Use a monotonically increasing request id (or store the "for which current id" tag) and discard prefetch resolutions that don't match the current card; or abort in-flight prefetches with `AbortController` when the card changes.

### done — 1.5 AI suggestion silently never works in demo mode
- **Where:** `backend/ai_suggest.py` + `backend/demo_data.py` (`demo_reply`, `_parse_email`)
- **Problem:** In demo mode all AI calls route to `demo_reply`, which parses the *discuss* prompt format (`--- Current email ---`) and returns prose. The suggestion path uses a different format (`--- Email to triage ---`) and expects a JSON object; `_parse` finds no JSON → suggestion is always `None`. The "Thinking about this one…" banner just disappears on every demo email, so demo mode fails to demo the headline AI feature (contradicting demo_data's stated goal of exercising every feature).
- **Fix:** Teach `demo_reply` (or a dedicated `demo_suggest`) to recognize the triage prompt and return a deterministic `{"action": ..., "reason": ...}` JSON based on the same keyword heuristics used in `_summary_for`.

### done — 1.6 `escAttr` inside inline `onclick` strings is not JS-safe (stored XSS vector)
- **Where:** `frontend/app.js` — `renderCard` banners, `openLabelModal`, `showAddRule`, `renderUndoBar`
- **Problem:** Values are interpolated into `onclick="doLabel('...')"` using `escAttr`, which HTML-encodes quotes (`&#39;`). The browser **HTML-decodes attribute values before evaluating them as JS**, so `&#39;` becomes `'` again in the JS context — a label name or rule action containing `'` breaks the handler, and a crafted value (e.g., a Gmail label named `x'),alert(1),('`) executes script. Risk is low (self-hosted, own labels) but the escaping is genuinely wrong.
- **Fix:** Stop generating inline JS strings. Render elements with `data-*` attributes and attach listeners via `addEventListener` (event delegation on the container). This also fixes the CSP story.

### done — 1.7 OAuth flow can be triggered inside a web request
- **Where:** `backend/auth.py` — `get_credentials`
- **Problem:** If `token.json` is missing/expired-beyond-refresh while the server is running in live mode, any Gmail call runs `InstalledAppFlow.run_local_server()` — it blocks the worker thread, tries to open a browser on the server machine, and the HTTP request hangs indefinitely.
- **Fix:** In request context, raise a clear 401/503 ("Gmail auth expired — run `setup_auth.py`") instead of starting an interactive flow. Only `setup_auth.py` should run the interactive flow.

### done — 1.8 `run.sh` has no demo-mode fallback and ignores the venv
- **Where:** `run.sh` vs `run.bat`
- **Problem:** `run.bat` checks for `client_secret.json` and falls back to demo mode; `run.sh` unconditionally runs `setup_auth.py` when `token.json` is absent — on a fresh clone with no client secret it crashes (`FileNotFoundError` in `from_client_secrets_file`). It also uses system `python3`/`uvicorn` instead of `.venv`, unlike the .bat.
- **Fix:** Mirror the .bat logic: check for `client_secret.json`, otherwise print "starting in demo mode"; prefer `.venv/bin/python -m uvicorn` when present.

### done — 1.9 Pydantic v2 protected-namespace warning on `model`/`model_name` fields
- **Where:** `backend/main.py` — `SuggestBody`, `DiscussBody`
- **Problem:** Fields named `model_name` collide with Pydantic v2's protected `model_` namespace and emit warnings at startup (and risk breakage in stricter future versions).
- **Fix:** Rename to `backend`/`backend_model` (or set `model_config = ConfigDict(protected_namespaces=())`).

### done — 1.10 Label badges can render raw label IDs on first load
- **Where:** `frontend/app.js` — `init()`
- **Problem:** `Promise.all([fetchLabels(), loadNextCard(), ...])` runs concurrently; `loadNextCard` frequently renders the first card **before** `labels` is assigned, so `renderCard` falls back to showing raw IDs (`Label_1234…`). Same ordering issue affects `openLabelModal` if opened very early.
- **Fix:** `await fetchLabels()` before `loadNextCard()`, or re-render badges once labels arrive.

### done — 1.11 "Re:" detection is case-sensitive when saving drafts
- **Where:** `frontend/app.js` — `saveDraft`
- **Problem:** `subject.startsWith("Re:")` misses `RE:`, `re:`, `Re :` → drafts get subjects like `Re: RE: Invoice`.
- **Fix:** Case-insensitive regex (`/^re:/i`) on the trimmed subject.

### done — 1.12 Reply drafts don't set threading headers or honor Reply-To
- **Where:** `backend/gmail_client.py` — `create_draft`; `frontend/app.js` — `saveDraft`
- **Problem:** The draft sets `threadId` but no `In-Reply-To`/`References` headers, so recipients' clients won't thread the reply; the `To` address is parsed from `From` and ignores any `Reply-To` header (common on newsletters/support systems).
- **Fix:** Fetch/return `Message-ID` and `Reply-To` headers with each message; set `In-Reply-To`/`References` on the draft and prefer `Reply-To` for the recipient.

### done — 1.13 Rules "domain" match can't match subdomains, and "equals" on sender is near-useless
- **Where:** `backend/rules_engine.py` — `evaluate`
- **Problem:** For senders like `Name <a@mail.example.com>` the text ends with `>` so `text.endswith(value)` never fires; `f"@{value}" in text` misses subdomains. `equals` compares the value against the **entire** `Name <email>` string, which users won't expect.
- **Fix:** Extract the actual email address (reuse `sender_reputation._extract_email`) before matching; make `domain` compare against the parsed domain (with optional subdomain suffix match) and `equals` compare against the bare address.

### done — 1.14 Demo reset doesn't reset everything
- **Where:** `backend/demo_data.py` — `reset()`; `backend/main.py` — `/demo/reset`
- **Problem:** Reset clears seeded history and reseeds, and clears seen ids (via reaching into the private `session_state._marked_read_ids` — an encapsulation smell), but leaves `snoozed.json` and `streaks.json` untouched. Snoozes and streak counts from the previous demo session survive "reset".
- **Fix:** Clear snooze entries and demo-era streak days on reset; add a public `session_state.reset()` instead of touching the private set.

### done — 1.15 Unhandled promise rejection from discarded prefetch suggestions
- **Where:** `frontend/app.js` — `prefetchNext`
- **Problem:** `fetchSuggestionFor()` is stored on `prefetch.suggestion` with no `.catch`. If the prefetch is discarded (model switched, undo, view change) and the request fails, the browser logs an unhandled rejection.
- **Fix:** Attach a no-op `.catch` when creating the prefetch promise (the consumer still handles errors via `attachSuggestion`).

### done — 1.16 Unbounded in-memory email cache
- **Where:** `backend/main.py` — `_current_email_cache`
- **Problem:** Every email ever viewed is kept in the dict forever (including full HTML bodies). Long sessions leak memory; also after a server restart, `suggest`/`smart-replies`/`_save_action` silently degrade because the cache is empty for the on-screen email.
- **Fix:** Cap it (small LRU / keep last ~10), and have `suggest` fall back to fetching the message from Gmail when the cache misses.

---

## 2. Framework / architecture issues

### done — 2.1 Not a git repository
The project directory isn't under version control. Given there are already secrets in the tree (below), `git init` + a first commit honoring the existing `.gitignore` should happen before anything else.

### done (no dup files remained; documented blast radius in README) — 2.2 Secrets sitting in the source tree
`backend/token.json`, `backend/client_secret.json`, plus **two** extra `client_secret_*.apps.googleusercontent.com.json` files live next to the code. They are gitignored, but: (a) duplicates should be deleted, (b) credentials belong outside the code directory (e.g., `data/` or an OS keychain), and (c) the token file grants full `gmail.modify` — worth documenting the blast radius in the README.

### 2.3 Every request re-reads and re-parses the entire JSONL history
`sender_reputation.get_sender_score`, `email_history.search_history`, and `analytics.get_full_analytics` each stream the whole `email_history.jsonl` per call. A single `/messages/next` + `/suggest` pair reads the file ~4 times (reputation in `next`, reputation + rules + history search in `suggest`). Fine at 100 records, painful at 50k.
**Fix plan:** either (a) load once into an in-process indexed store (by sender, by token) invalidated on append, or (b) move to SQLite (FTS5 gives you real search for the RAG feature too). SQLite is the better long-term answer.

### done (atomic writes; per-module locks deferred) — 2.4 No file locking / concurrent-write safety
`email_history.jsonl`, `rules.json`, `settings.json`, `snoozed.json` are all read-modify-write with no locking. The frontend fires overlapping requests (prefetch suggestion + action + streak update), and `--reload` runs can double-execute. `remove_last_action` rewrites the whole file non-atomically — a crash mid-write loses history.
**Fix:** write-to-temp-then-rename for whole-file writes; a simple `threading.Lock` around each store module; SQLite solves this wholesale.

### done — 2.5 Fresh API clients built per call
`gmail_client._service()` rebuilds the discovery client on **every** operation (expensive — discovery doc parse), and `openai_client`/`claude_client` construct new SDK clients per chat. Cache them at module level (Gmail service per-credentials, SDK clients once).

### 2.6 Sync endpoints doing network I/O
All endpoints are sync `def`s (fine — FastAPI threadpools them), but AI calls take up to 120 s (`ollama_client` timeout), which ties up threadpool workers. Consider `async def` + async SDK variants (`httpx.AsyncClient`, `AsyncOpenAI`, `AsyncAnthropic`) for the AI endpoints, or at least a lower timeout + retry.

### 2.7 Unpinned dependencies
`requirements.txt` is all `>=`. A fresh install a year from now gets different majors (the OpenAI/Anthropic SDKs break APIs regularly). Pin with `==` (or add a lockfile via `pip-tools`/`uv`).

### 2.8 Zero tests
The only test is the `__main__` parser self-check in `ai_suggest.py`. The most fragile logic — rules evaluation, reputation scoring, snooze skip-set math, undo bookkeeping, streak computation — is all untested. A small `pytest` suite with a temp `data/` dir would catch most of the bugs in §1 mechanically.

### done — 2.9 CORS config oddities
`allow_origins` includes `"null"` (allows any `file://` page to call the API) and a stale `FRONTEND_ORIGIN` default of `:5173` even though the frontend is now served same-origin from `:8080`. Since there's no auth at all on the API, tighten to same-origin only, and consider binding uvicorn explicitly to `127.0.0.1`.

### done (startup hint added; re-eval on request deferred) — 2.10 `DEMO_MODE` frozen at import time
Completing OAuth while the server runs doesn't switch to live mode until restart, and the run scripts don't say so. Either re-evaluate on request or print a clear "restart to go live" hint.

### done — 2.11 Error responses leak raw exception text to the UI
Every endpoint does `HTTPException(500, detail=str(e))` and the frontend toasts the raw text (stack-ish messages, API key errors, etc.). Map known failures (Ollama down, missing API key, Gmail 401) to short human messages; log the full trace server-side.

### done — 2.12 Duplicated system prompt
`ai_router.DEFAULT_SYSTEM_PROMPT` is a byte-for-byte copy of `personas.BUILTIN_PERSONAS["default"]["system_prompt"]`. They will drift. Have the router pull the default persona from `personas`.

### partial (persona PUT/DELETE + /snooze/list now used; /snooze/due removed; hourly_distribution now rendered — /reputation* and /history/recent|search still unused) — 2.13 Dead endpoints / dead data
`/snooze/list`, `/snooze/due`, `/reputation`, `/reputation/{sender}`, `/history/recent`, `/history/search`, persona `PUT`/`DELETE` are never called by the frontend; `analytics.hourly_distribution` is computed but never rendered. Either surface them in the UI (several are good features, see §3/§5) or delete them.

---

## 3. UI / UX improvements

### done — 3.1 Spacebar is a dangerous default
`Space` applies the AI suggestion. Users instinctively press space to scroll a long email; because focus is on `body`, it insta-archives (or whatever the AI suggested) with no confirmation. **Fix:** require a modifier or a different key (e.g., `Enter`), or only enable Space-to-apply once the suggestion banner is focused/visible and the email isn't scrollable.

### done (count; "next up" peek deferred) — 3.2 No queue context — "how many left?"
The one-card-at-a-time flow gives no sense of progress. Show "12 unread remaining" in the header (Gmail's `resultSizeEstimate` gives this almost free) and a small "next up" peek — the prefetch data is already there.

### done (links open in new tab; auto-height deferred) — 3.3 Links inside emails don't work
The HTML body iframe uses `sandbox=""`, which blocks link navigation entirely — clicking a link silently does nothing. Fix: sanitize the HTML server-side (strip scripts/forms), rewrite links to `target="_blank" rel="noopener"`, and use `sandbox="allow-popups allow-popups-to-escape-sandbox"`. Also give the iframe auto-height (postMessage from a tiny injected script or `srcdoc` measurement) — a fixed-height scrollbox inside a page is awkward.

### done (focus save/restore + trap + labelledby title; kept div, not <dialog>) — 3.4 Modal accessibility & focus management
The label/snooze modal has no focus trap, focus isn't moved into it on open nor restored on close, `Escape` only works while in triage view **with** a current message, and the title is swapped by `document.querySelector(".modal h3")` (brittle). Use `<dialog>` or add `aria-modal`, focus the first option on open, and make Escape close it unconditionally.

### done (feature toggles already update in place — verified no wholesale rebuild) — 3.5 Settings page re-renders wholesale on every toggle
Flipping one feature checkbox re-fetches settings + rules and rebuilds the entire page, losing scroll position and any open inline form. Update only the toggled row's state; keep forms mounted.

### done — 3.6 Snooze is a black hole
There's no way to see what's snoozed or when it returns (`/snooze/list` exists, unused). Add a "Snoozed (3)" chip in the header opening a list with wake times + "wake now" — this pairs with bug 1.1.

### done (wording only) — 3.7 "Rule match: auto-archive" wording is misleading
The banner says "auto-" but nothing is automatic — the user must click Apply. Either rename ("Rule suggests: Archive") or add a real auto-apply option per rule (with an activity log so it stays trustworthy).

### done (added `u` shortcut for newest; two-deep bar kept) — 3.8 Undo bar copy and placement
"Most recent / One before" labels are wordy and the two-item stack is unusual. A single toast-style "Archived — Undo (⌘Z)" with a `u` shortcut covers 95% of cases; keep the two-deep stack but bind `u` to the newest.

### done — 3.9 Error and empty states
- Connection error state has no Retry button (only "Check again" on the *empty* state).
- Suggestion failures are invisible (banner just disappears) — a subtle "AI unavailable" hint would explain why.
- The raw error toasts (§2.11) read like stack traces.

### done (health check + grey-out; selector still in 2 places) — 3.10 Model selector duplication + no key validation
The Ollama/OpenAI/Claude toggle appears in both the header and the discuss panel; neither indicates whether the corresponding key/host is actually configured — picking Claude with no `ANTHROPIC_API_KEY` just errors at use time. Grey out unconfigured backends (a `/health/ai` endpoint reporting which backends are usable is ~20 lines).

### done — 3.11 Debug button is a first-class header item
"Debug" sits next to Triage/Analytics/Settings in the top nav. Hide behind a keyboard shortcut (`Ctrl+D`) or only show when `?debug=1`.

### done — 3.12 Keyboard discoverability
There are great shortcuts but no help overlay. Add a `?` overlay listing them.

### done (streak folded into /history/stats; hourly chart added; sparkline end-labels deferred) — 3.13 Analytics gaps
- Streak data is only fetched via `/analytics`, so disabling analytics but keeping streaks on hides streaks everywhere.
- `hourly_distribution` is computed but not shown — a "when you triage" heatmap row is a nice, free win.
- Sparkline bars have `title` tooltips only; consider labels on the first/last date.

### done — 3.14 Personas: create-only
Custom personas can be created from Settings but never edited or deleted from the UI (the endpoints exist). Add edit/delete affordances, and show which persona is active in the discuss panel header.

---

## 4. Efficiency improvements

1. **Gmail message queue instead of re-listing** (`gmail_client.get_next_unread`): every advance re-runs `messages.list` from page 1 and skips seen ids client-side. Fetch a page of ids once, keep an in-memory queue, pop from it, refresh when empty. Cuts Gmail API calls per triage from 2 to ~1.02 and removes the O(seen) scan.
2. **Batch header-only fetches:** `format="full"` downloads entire MIME trees including attachments' structure; `format="metadata"` + lazy body fetch (or Gmail batch requests) would speed prefetch noticeably.
3. **History store indexing / SQLite** (see §2.3) — the single biggest scalability fix.
4. **done** — **Cache `settings.load()`** per request (or mtime-based): `is_feature_enabled` reads and parses the JSON file up to 4× within one `/messages/next`.
5. **Reuse SDK/service clients** (see §2.5).
6. **done** — **`streaks.record_activity` writes the file on every action** even when today is already recorded — early-return before the save when nothing changed.
7. **done (streak folded; chat rebuild left as-is)** — **Frontend:** `renderChatMessages` rebuilds all chat HTML per message (fine for short chats, but trivially incremental); `loadStats` fires a second `/analytics` request solely for the streak number — fold streak into `/history/stats`.
8. **done** — **`demo_data.ensure_seeded` scans the whole history file at every startup** for the seed tag — write a small `data/.demo_seeded` marker instead.

---

## 5. Feature suggestions

### High value, low effort
- **Snoozed view + wake notifications** — the backend is 90% there (§3.6, bug 1.1).
- **AI backend health check** — grey out unconfigured models (§3.10).
- **"Remaining count" + session summary** — "You triaged 23 emails in 9 minutes" on hitting inbox-zero; pairs beautifully with the streaks feature.
- **Auto-apply rules (opt-in per rule)** with an activity log — turns the rules engine from a suggestion banner into actual automation.
- **Learn-a-rule prompt** — after the user archives the same sender 3 times, offer "Always archive this sender?" one-click rule creation. The reputation data already detects this; it just never closes the loop into a rule.
- **Unsubscribe helper** — parse the `List-Unsubscribe` header and show a one-click "Unsubscribe & archive" action on newsletters. Huge triage-app win.

### Medium effort
- **Thread context** — show previous messages in the thread (collapsed) instead of a single message; replies drafted without thread context are risky.
- **Send, not just draft** — an explicit "Send now" (with a 5-second undo) next to "Save as Gmail Draft".
- **Streaming AI responses** — discuss replies currently block up to 120 s; SSE streaming (all three backends support it) makes the chat feel 10× faster.
- **Bulk triage mode** — a list view where rule/reputation matches are pre-checked and can be applied in one batch ("Archive all 14 newsletters").
- **Embeddings-based RAG** — replace keyword-overlap search with local embeddings (Ollama `nomic-embed-text` keeps it local-first) + SQLite-vec; the "how did I handle this before" context gets dramatically better.
- **Attachment awareness** — show attachment chips (name/size) on the card; "has invoice PDF" is a strong triage signal for both users and the AI suggester.
- **Calendar integration** — detect dates/meeting requests and offer "Add to calendar" (ICS file generation keeps it dependency-free).

### Bigger / just cool
- **Daily digest mode** — a morning summary email/page: "23 new: 3 need replies (listed), 12 newsletters (archive all?), 8 FYI" — generated by the AI suggester run over the whole inbox in background.
- **Triage sessions with a timer** — "clear 20 emails in 10 minutes" gamification; streaks already lay the groundwork.
- **Multi-account support** — the storage layer is single-user global state; namespacing by account unlocks work+personal.
- **PWA / mobile layout** — the card-at-a-time model is *made* for swipe gestures (left = archive, right = reply); a manifest + touch handlers would make this a genuinely good phone app.
- **Voice triage** — read the summary aloud, accept "archive / reply saying I'll be there" voice commands; the AI plumbing is already in place.
- **Weekly email report** — "your inbox this week": volume trends, top time-sinks, slowest replies — the analytics module already computes most inputs.
