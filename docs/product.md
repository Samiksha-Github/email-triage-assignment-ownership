# Product principles

## Purpose

Email Triage helps developers and power users clear Gmail with deliberate,
one-at-a-time decisions. Success means reaching inbox zero without losing useful
context or allowing automation to make irreversible choices.

## Core principles

1. **Focus over volume.** Show one email and one clear decision at a time.
2. **Speed is respect.** Keyboard shortcuts and prefetching keep the loop immediate.
3. **Human approval is the boundary.** AI may recommend or draft, but never send or
   file without confirmation.
4. **Transparent actions.** The interface states when filing will label, archive,
   mark read by default, or preserve unread state with `Shift`.
5. **Local by default.** Persist state in inspectable local files and support a fully
   local Ollama path.
6. **Reversibility builds trust.** Preserve original read state and make every
   decision in the session undoable, in any order, from the History panel.
7. **Hardware fails; mail shouldn't.** A stuck or chattering key pauses shortcuts
   instead of triaging the inbox on its own, and offers to undo what it already did.
8. **Orientation should be immediate.** A first-run guide explains the decision loop,
   safety boundaries, and essential controls without requiring external documentation.

## Experience

The product should feel focused, sharp, and quiet. It deliberately avoids Gmail's
multi-panel density, generic dashboard card grids, and excessive gamification.

Accessibility targets WCAG AA, complete keyboard operation, visible focus states,
reduced-motion support, and direct error messages.
