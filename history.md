# Decision & Change History

A running log of what was proposed, decided, and built — and why. Newest first.

## 2026-07-08 — In-app Gmail re-authentication

**Problem:** Live token expired (Google expires refresh tokens after 7 days in "Testing" status). Every Gmail call 500'd; `setup_auth.py` was fussy (the error told users to run `python`, which doesn't exist here — only `python3` — and it must run from `backend/`).
**Fixed:**
- Global `AuthRequired` handler → clean **503 `{detail, auth_required}`** on every endpoint (not just wrapped ones); `fetchMessage` now throws on non-2xx so an expired token shows an actionable state, not a fake "Inbox clear".
- **In-app re-auth:** `POST /auth/reconnect` runs the Google OAuth flow in a background thread (opens the browser locally), writes a fresh `token.json`, and resets the cached Gmail service; `GET /auth/status` reports `{authorized, in_progress, error}`. The UI shows a **"Reconnect Gmail"** button on auth-expiry and polls until authorized, then resumes automatically.
- **Decision:** deliberately do NOT auto-fall-back to demo mode on expiry — that would show fake sample emails as if real. Show a clear reconnect prompt instead.
- Fixed the CLI hint to `python3 backend/setup_auth.py`; documented the 7-day expiry + "In production" fix in the README.
- **Follow-up bug:** after reconnecting, the card crashed with `labels.find is not a function` — `fetchLabels()` had stored the 503 error object (not an array) during the expired window. Hardened `fetchLabels`/`fetchSnoozed` to always return arrays, and `pollAuth` now re-fetches labels after a successful reconnect. Verified live: `/labels` returns 15, `/messages/next` 200.
- **Decision (user):** keep the 7-day re-auth (Testing status) — it's stable/sustainable via the Reconnect button; publishing to "In production" is optional.

## 2026-07-08 — Session summary (FABLE audit sweep)

Worked through `FABLE.md` (external audit) top-to-bottom, marking each item `done` in place, committing + pushing at every review break. **Status at session end:**
- **§1 Bugs: 16/16 done.** · **§3 UI/UX: 14/14 done.**
- **§2 Architecture:** 2.1, 2.2, 2.4, 2.5, 2.9, 2.10, 2.11, 2.12 done; 2.13 partial. Deferred by decision: 2.3 (SQLite), 2.6 (async), 2.7 (pin deps).
- **§4 Efficiency:** 4.4, 4.6, 4.7, 4.8 done (+2.5). Deferred: 4.1/4.2 (live-Gmail perf, low value at demo scale), 4.3 (=SQLite).
- **§5 Features:** not started — it's a net-new wishlist, not defects.
- **Screenshots added** to `docs/screenshots/`: triage-queue-and-suggest, snoozed-chip, analytics-hourly, persona-edit (each with a 3-sentence `.txt`).
- **New routines this session:** commit+push at every break; screenshot+blurb for demo-worthy visible changes.
- **Next time:** pick a §5 feature (recommended: unsubscribe helper, learn-a-rule) or the SQLite migration; finish 2.13 cleanup.
- **Env note:** the `.venv` is empty — deps live in system `python3`; app runs fine, `run.sh` degrades gracefully.

## 2026-07-08 (§3 done) — persona edit/delete + cheap §4 wins

Screenshot in `docs/screenshots/persona-edit.png`. **§3 is now fully complete.**
- **3.14 Personas editable/deletable.** Settings lists custom personas with Edit/Delete (wired to the previously-unused `PUT`/`DELETE /personas`); the Discuss panel header shows the active persona as a badge. Partially retires §2.13 dead endpoints.
- **4.4 Settings cache.** `settings.load()` caches by file mtime — `is_feature_enabled()` no longer re-reads/parses the JSON several times per `/messages/next`. `save()` bumps mtime → cache auto-invalidates.
- **4.6 Streaks early-return.** `record_activity()` skips the disk write when today is already recorded and the best streak hasn't changed.

## 2026-07-08 (§3 batch 3) — accessibility, error states, analytics

Screenshot in `docs/screenshots/analytics-hourly.png`.
- **3.4 Modal a11y.** Shared `showModal()`/`closeModal()` save & restore focus, a Tab focus-trap keeps focus inside, title has a stable id (`aria-labelledby`), `aria-modal="true"`. (Kept the div rather than migrating to `<dialog>`.)
- **3.9 Error/empty states.** Connection-error state gets a **Retry** button; a failed/empty AI suggestion now shows a muted "AI unavailable / No suggestion" hint instead of vanishing; added `errText()` so toasts show the backend's `detail` message (paired with 2.11) rather than raw JSON.
- **3.13 Analytics gaps.** Streak folded into `/history/stats` (survives analytics-off, and kills the header's second `/analytics` request — also closes §4.7); added the **"When you triage"** hourly-distribution chart (was computed, never shown).
- **3.5** Verified feature toggles already update in place (no wholesale rebuild) — no change needed.

## 2026-07-08 (later still) — §3 UI/UX batch 2

Screenshot in `docs/screenshots/snoozed-chip.png`.
- **3.6 Snooze black hole → visible round-trip.** Snooze entries now store subject/sender; a header **"Snoozed (N)"** chip opens a list with wake times and a **"Wake now"** button (new `POST /snooze/{id}/wake`, which cancels the snooze so it re-enters the queue). Removed the dead `/snooze/due` endpoint.
- **3.3 Email links work.** iframe `sandbox` now allows popups (still no `allow-scripts`, so email JS stays inert); links get `target=_blank rel="noopener noreferrer"` + a `<base target="_blank">` so clicking opens a new tab instead of silently doing nothing. Auto-height deferred (needs scripts in the frame).
- **3.8 Undo `u` shortcut.** Bound `u` to undo the newest action; kept the two-deep bar.
- **3.11 Debug hidden.** Debug button only shows with `?debug=1` — top nav is now just Triage / Analytics / Settings.

## 2026-07-08 (later) — §3 UI/UX batch 1

Cohesive keyboard + header pass (all demo-worthy; screenshot in `docs/screenshots/triage-queue-and-suggest.png`):
- **3.1** AI suggestion now applies on **Enter**, not Space — Space was insta-archiving when users tried to scroll a long email. Also added a modal-open guard so triage shortcuts don't fire under the label/snooze/help overlays.
- **3.2** Header shows a live **"N left"** queue-count chip; `/messages/next` returns `remaining` (exact in demo, `resultSizeEstimate` in live).
- **3.10** New **`/health/ai`** endpoint reports which backends are configured; the model toggle greys out unavailable ones and auto-switches off an unconfigured selection. (Selector still appears in header + discuss — dedup deferred.)
- **3.12** **`?`** opens a keyboard-shortcut help overlay (Esc / backdrop to close).

## 2026-07-08

### FABLE.md audit — fixing findings in order of importance
Worked through the external audit in `FABLE.md`, marking each item `done` in place. New standing routine: **commit + push at every break before review** (in addition to the existing session-end routine), and screenshot+3-sentence blurb in `docs/screenshots/` for demo-worthy visible changes.

**§1 Bugs — all 16 fixed:**
- **1.1** Snooze no longer `mark_seen`s the email (it stayed hidden until restart); `/messages/next` sweeps due snoozes so they reappear when due.
- **1.2** Demo-mode guards added to `unarchive_message`/`mark_unread`/`remove_label` — undo no longer triggers a real OAuth flow (crash/hang).
- **1.3** `currentMessage=null` on inbox-clear so keyboard shortcuts stop re-acting on the last email.
- **1.4/1.15** Prefetch race fixed with a generation token; discarded prefetch suggestions get a `.catch` (no unhandled rejection).
- **1.5** Demo AI now answers the triage prompt with deterministic `{action,reason}` JSON — the headline suggestion feature works offline.
- **1.6** Removed all interpolated inline-`onclick` JS strings (XSS/quoting vector); switched to `data-*` + one delegated click/keydown handler.
- **1.7** `get_credentials(interactive=False)` raises `AuthRequired` in-request instead of launching a browser flow; only `setup_auth.py` runs it interactively.
- **1.8** `run.sh` mirrors `run.bat`: demo fallback when no client secret, prefers `.venv` only if it actually has uvicorn.
- **1.9** Pydantic `model_` protected-namespace warning silenced via `ConfigDict(protected_namespaces=())`.
- **1.10** `await fetchLabels()` before first card so badges show names, not raw IDs.
- **1.11** Case-insensitive `Re:` detection when drafting.
- **1.12** Drafts set `In-Reply-To`/`References` and prefer `Reply-To`; messages now carry those headers.
- **1.13** Sender rules match on parsed address/domain (subdomains included); `equals` compares the bare address.
- **1.14** Demo reset also clears snoozes + streaks; added public `session_state.reset()`.
- **1.16** In-memory email cache capped (LRU-ish, 30); `suggest`/`smart-replies`/`_save_action` fall back to `gmail_client.get_message()` on a miss.

**§2 Architecture (curated, high-value/low-risk):**
- **2.1** Confirmed under git.
- **2.2** No duplicate secrets remained; documented the `gmail.modify` blast radius + no-auth/localhost caveat in the README.
- **2.4** Atomic whole-file writes via new `backend/atomicio.py` (temp + `os.replace`) across settings/personas/rules/snooze/streaks and the `email_history` undo rewrite — a crash mid-write can't corrupt/lose data. Per-module locks deferred.
- **2.5** Cached the Gmail discovery client and the OpenAI/Anthropic SDK clients (were rebuilt per call).
- **2.9** CORS: dropped `"null"` and the stale `:5173` default; same-origin `:8080` only.
- **2.11** `_http_error()` maps exceptions to short human messages (Ollama down / bad key / auth expired) and logs the full trace server-side.
- **2.12** `ai_router.DEFAULT_SYSTEM_PROMPT` now references the built-in default persona instead of a byte-copy.
- **2.10** Startup prints a clear DEMO-vs-LIVE + "restart to go live" hint. Re-eval-on-request deferred.
- **§4.8** Demo seeding uses a `data/.demo_seeded` marker instead of scanning history each startup (with a migration guard so existing installs don't double-seed).

**Deferred (with reasons):** 2.3 SQLite, 2.6 async, 2.7 pin deps, 2.13 dead endpoints (several are features §3/§5 wants surfaced, not deleted). §3 UI/UX and §5 features not yet started.

## 2026-06-30

### OAuth token recovery (bugfix)
- **Problem:** App 500'd on every request — the stored Gmail token was revoked, and `auth.py` only handled *expired* tokens, so the refresh raised and crashed. The client-secret file had also been removed from the repo by a pull (it's now gitignored as a secret).
- **Decided / done:** Restored the client secret from git history (local only), deleted the dead token, and hardened `auth.py` to catch `RefreshError` and fall back to interactive re-login instead of crashing. `run.sh` already re-runs `setup_auth.py` when no token exists.

### Suggestion plumbing audit + fix
- **Checked:** History of every decision (archive / mark-read / label / skip / snooze / draft) is logged to `data/email_history.jsonl` and feeds reputation + RAG. Confirmed working.
- **Fixed:** `applyRuleAction` silently no-op'd for `label`/`snooze` suggestions (reputation normalizes them to bare verbs). Now routes bare `label`→picker, `snooze`→menu, and `reply`→Discuss.

### AI auto-suggestion (feature)
- **Proposed:** Send the email + the user's rules + sender history + past interactions to the selected model and get one recommended action.
- **Decided:** Separate `POST /messages/{id}/suggest` called async after the card renders (email shows instantly, suggestion fills in). Model returns strict JSON `{action, reason}`, validated against `archive/mark-read/skip/snooze/label/reply`. **Suggest-then-confirm**, not auto-execute — auto-archiving on a guess risks losing real mail. Apply via button or **Spacebar**.
- **Payload kept lean:** body capped at 1500 chars; sender action counts; rules; top-3 past emails. ~700–1,100 tokens/email (~$0.0002 on gpt-4o-mini).

### Undo (feature)
- **Proposed:** Reversible actions with an undo that persists across emails.
- **Decided / done:** `POST /messages/{id}/undo` reverses the Gmail change (un-archive, mark-unread, remove-label, cancel-snooze), un-marks seen so the email re-enters the queue, and removes the history record so analytics/reputation stay accurate. Client keeps the **last 2** actions.

### Header model selector
- Moved the model toggle into the header next to the title (it's used from the first email). Picking a model persists as default and stays in sync with Discuss + Settings.

### 1-ahead prefetch (feature)
- **Proposed:** Make "Next" instant by warming the next email + its suggestion.
- **Decided:** Prefetch exactly **1 ahead** (so quitting wastes at most one call). Added `?exclude=` to `/messages/next` so the client can peek without marking the current email seen. Falls back to a normal fetch if the warm slot isn't ready; invalidated on model switch and undo.
- **Rejected extras** (cost is negligible, so not worth the complexity): skip-AI-when-a-rule-decides, server-side suggestion cache, body trimming. **Kept RAG context** — it grounds the "reason" line, which the user reads and sanity-checks.

### Undo polish
- **Asked:** Undo should also *go back* to the email, and the two undo buttons were hard to tell apart.
- **Done:** Undo now re-renders the undone email as the current card (re-decide from there). Buttons show two lines — `Most recent · <Action>` / `One before · <Action>` plus the email subject — with the most-recent one accent-bordered as the default.
