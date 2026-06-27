"""
Smart reply suggestions based on email content.

Provides quick one-tap reply options without needing a full AI conversation.
Analyzes the email to suggest contextual short replies.
"""

import re

# Common patterns and their suggested quick replies
PATTERNS = [
    {
        "triggers": [r"meeting", r"schedule", r"calendar", r"call", r"sync"],
        "replies": [
            "Works for me, let's do it.",
            "Can we push this to next week?",
            "I'll check my calendar and get back to you.",
        ],
    },
    {
        "triggers": [r"review", r"feedback", r"thoughts", r"opinion", r"what do you think"],
        "replies": [
            "I'll take a look and get back to you today.",
            "Looks good to me, go ahead.",
            "I have a few thoughts -- let me write them up.",
        ],
    },
    {
        "triggers": [r"deadline", r"urgent", r"asap", r"by (today|tomorrow|end of)"],
        "replies": [
            "On it.",
            "Acknowledged, I'll prioritize this.",
            "Need a bit more time -- can we extend to end of week?",
        ],
    },
    {
        "triggers": [r"thank", r"appreciate", r"grateful"],
        "replies": [
            "Happy to help!",
            "Anytime.",
            "Glad it was useful.",
        ],
    },
    {
        "triggers": [r"question", r"wondering", r"could you", r"can you", r"help"],
        "replies": [
            "Sure, happy to help with that.",
            "Let me look into this and follow up.",
            "Good question -- here's what I know:",
        ],
    },
    {
        "triggers": [r"invite", r"event", r"conference", r"webinar", r"rsvp"],
        "replies": [
            "Thanks for the invite! I'll be there.",
            "Unfortunately I can't make it this time.",
            "Sounds interesting, let me check my schedule.",
        ],
    },
]

# Default replies when no pattern matches
DEFAULT_REPLIES = [
    "Thanks, got it.",
    "I'll follow up on this.",
    "Let me get back to you on this.",
]


def suggest_replies(subject: str, body: str, sender: str) -> list[str]:
    """Generate smart reply suggestions based on email content."""
    text = f"{subject} {body}".lower()

    matched_replies = []
    for pattern in PATTERNS:
        for trigger in pattern["triggers"]:
            if re.search(trigger, text, re.IGNORECASE):
                matched_replies.extend(pattern["replies"])
                break

    if not matched_replies:
        return DEFAULT_REPLIES

    # Deduplicate while preserving order, cap at 3
    seen = set()
    unique = []
    for r in matched_replies:
        if r not in seen:
            seen.add(r)
            unique.append(r)
        if len(unique) >= 3:
            break

    return unique
