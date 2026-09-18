# Changelog

Notable user-facing changes are documented here.

## Unreleased

### Added

- **History panel** (`H`): every decision this session, each undoable on its own and
  in any order. The undo bar links to it once there are more than two.
- **Stuck-key protection.** Holding a key never repeats an action. A key that is held
  down, never releases, or chatters pauses all shortcuts, shows which key, and offers
  one click to undo the decisions it already made. Shortcuts resume once the key is
  quiet, or only by button if it keeps happening.
- **Instant decisions.** The next email appears immediately while the Gmail change is
  saved in the background, with the next two emails and their AI suggestions
  preloaded. A change Gmail rejects is flagged in History and the email returns to
  the queue.
- Remote images and other remote content in email HTML are blocked by default, so
  tracking pixels can't report an open. Load them per message, or turn the setting off.
- Two-column triage layout on wide screens: the email on the left, every decision on
  the right and above the fold — including Discuss & Draft.
- `LABEL_GUIDE.local.md`: describe your own labels in a Git-ignored file. The shipped
  `LABEL_GUIDE.md` is a generic example, so a personal taxonomy never reaches a public repo.
- `stop.bat` for Windows.

### Fixed

- Gmail calls shared one HTTP connection across FastAPI's worker threads, which
  corrupted TLS under concurrent requests (`SSL: WRONG_VERSION_NUMBER`,
  `DECRYPTION_FAILED_OR_BAD_RECORD_MAC`). Each thread now uses its own connection.
- `/messages/next` re-paged the whole inbox on every card, so triage got slower the
  longer a session ran. A queue cursor pages once and walks it in memory.
- The queue counter no longer drifts while decisions are in flight.
- Browsers could run a cached `app.js` against an updated `index.html` after an
  upgrade; static files now revalidate.

- Label-first triage with concrete AI label recommendations.
- Editable Markdown label taxonomy supplied to the AI prompt.
- Stable `1`–`9` shortcuts derived from numbered top-level Gmail labels.
- **All inbox** mode for read and unread mail, processed newest first.
- Append-only local action audit log with persistent totals.
- Shift-modified label actions that file a message while preserving its unread state.
- A first-run product tour with a permanent Guide button for reopening it.

### Changed

- The first-run tour is offered in a slim bar instead of opening over the email.
- **All inbox** mode is remembered across reloads.
- Settings, AI health, and labels load in parallel at startup.

- Filing under a label now marks the message read and archives it atomically.
- Undo restores the message's original read/unread state.
- Live analytics, reputation, and AI context exclude demo-seeded records.
- Public setup documentation now separates the safe demo, Gmail OAuth, AI provider,
  and label-taxonomy steps.

### Fixed

- Intermittent `SSL: WRONG_VERSION_NUMBER` / `DECRYPTION_FAILED_OR_BAD_RECORD_MAC`
  errors and 500s when several requests ran at once. One Gmail connection was shared
  across server threads; each thread now has its own, and idempotent calls retry once.
- Walking the queue no longer re-pages Gmail from the top for every email; message ids
  are paged once and reused, so later emails in a session load as fast as the first.
- The remaining-count no longer subtracts emails handled in the other queue mode, and
  no longer shows a stale number right after a decision.
- Email history is parsed once and cached until it changes, instead of on every card.
- A message deleted in Gmail mid-session is skipped instead of breaking the queue.
- After an update, browsers could run the new page against a cached old script.
- Label badges are now HTML-escaped like every other field.
- Keyboard shortcut hints are no longer read out as part of button names.

### Removed

- The redundant `gmail.readonly` OAuth scope (`gmail.modify` already covers reading).
  Existing tokens keep working.

## 0.2.0 — 2026-07-08

### Added

- In-app Gmail reauthentication.
- AI action suggestions and one-ahead message prefetching.
- Two-level undo, snoozed-message management, custom AI personas, sender reputation,
  triage rules, and hourly analytics.
- Dark/light themes, keyboard help, provider health checks, and a zero-key demo mode.

### Fixed

- OAuth expiry now produces a reconnect state instead of a false empty inbox.
- Snoozed messages re-enter the queue when due.
- Drafts honor `Reply-To` and Gmail threading headers.
- Email HTML remains sandboxed while links can open safely in a new tab.

## 0.1.0 — 2026-06-30

- Initial local Gmail triage workflow.
- Archive, mark-read, label, skip, discuss, and Gmail draft actions.
- Ollama, OpenAI, and Claude provider routing.
