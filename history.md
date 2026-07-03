# Decision & Change History

A running log of what was proposed, decided, and built — and why. Newest first.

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
