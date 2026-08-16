# Changelog

Notable user-facing changes are documented here.

## Unreleased

### Added

- Label-first triage with concrete AI label recommendations.
- Editable Markdown label taxonomy supplied to the AI prompt.
- Stable `1`–`9` shortcuts derived from numbered top-level Gmail labels.
- **All inbox** mode for read and unread mail, processed newest first.
- Append-only local action audit log with persistent totals.
- Shift-modified label actions that file a message while preserving its unread state.
- A first-run product tour with a permanent Guide button for reopening it.

### Changed

- Filing under a label now marks the message read and archives it atomically.
- Undo restores the message's original read/unread state.
- Live analytics, reputation, and AI context exclude demo-seeded records.
- Public setup documentation now separates the safe demo, Gmail OAuth, AI provider,
  and label-taxonomy steps.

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
