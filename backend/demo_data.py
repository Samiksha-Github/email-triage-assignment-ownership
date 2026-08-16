"""
Demo mode: a built-in sample inbox and a keyless AI assistant.

The point of demo mode is that anyone can clone the repo and immediately try
the *productivity loop* -- triage a card, watch rules/reputation fire, draft a
reply, see analytics move -- without setting up Gmail OAuth or paying for an
LLM. The sample inbox below is hand-built to exercise every feature at least
once, so a first run is a guided tour rather than an empty shell.
"""

import json
import re
from datetime import datetime, timedelta
from pathlib import Path

import atomicio

DATA_DIR = Path(__file__).parent.parent / "data"
HISTORY_FILE = DATA_DIR / "email_history.jsonl"
RULES_FILE = DATA_DIR / "rules.json"
SEEDED_MARKER = DATA_DIR / ".demo_seeded"  # cheap flag, avoids scanning history each startup

# Sentinel marking a history record as demo-seeded, so we can detect/reset it.
SEED_TAG = "__demo_seed__"

# A couple of starter rules so the rules-engine banner fires out of the box.
SEED_RULES = [
    {"id": 1, "field": "subject", "match": "contains", "value": "expense report",
     "action": "archive", "enabled": True, SEED_TAG: True},
    {"id": 2, "field": "subject", "match": "contains", "value": "webinar",
     "action": "label:Label_ReadLater", "enabled": True, SEED_TAG: True},
]


# ── Labels ──────────────────────────────────────────────────────────────────

LABELS = [
    {"id": "INBOX", "name": "INBOX"},
    {"id": "Label_NeedAction", "name": "1 - Need action RN"},
    {"id": "Label_Appointments", "name": "2 - Appointments"},
    {"id": "Label_Important", "name": "3 - Important history"},
    {"id": "Label_Recruiting", "name": "4 - Career and jobs"},
    {"id": "Label_Finance", "name": "5 - Money and bills"},
    {"id": "Label_School", "name": "6 - School and courses"},
    {"id": "Label_Hobby", "name": "7 - Hobby stuff"},
    {"id": "Label_ReadLater", "name": "7 - Hobby stuff/Read later"},
    {"id": "Label_Security", "name": "8 - Security"},
    {"id": "Label_Random", "name": "9 - Random + orders"},
    {"id": "Label_Customers", "name": "Customers"},
    {"id": "Label_Investors", "name": "Investors"},
]


def _html(body: str) -> str:
    """Wrap plain paragraphs in a minimal, theme-neutral HTML document."""
    return (
        "<html><body style=\"font-family:-apple-system,Segoe UI,Roboto,sans-serif;"
        "font-size:15px;line-height:1.55;color:#1a1a1a;padding:4px 2px;\">"
        + body
        + "</body></html>"
    )


# ── Sample inbox ────────────────────────────────────────────────────────────
# Ordered so the very first card already shows a rule match AND a reputation
# suggestion -- the "this thing is smart" moment -- then walks through replies,
# labels, snooze candidates, and a real deadline.

INBOX = [
    {
        "id": "demo-001",
        "thread_id": "demo-t-001",
        "subject": "The Overengineered Weekly — Issue #142: Your microservice has too many services",
        "sender": "The Overengineered Weekly <newsletter@overengineered.dev>",
        "date": "Today, 7:02 AM",
        "snippet": "This week: when 12 services should have been 3, plus a love letter to the boring monolith.",
        "body": (
            "This week: when 12 services should have been 3, a love letter to the "
            "boring monolith, and why your Kafka cluster is just a queue that "
            "judges you.\n\nRead online · Unsubscribe"
        ),
        "body_html": _html(
            "<h2 style='margin:0 0 8px'>The Overengineered Weekly</h2>"
            "<p style='color:#666;margin:0 0 16px'>Issue #142 · 6 min read</p>"
            "<p><strong>This week:</strong></p>"
            "<ul>"
            "<li>When 12 services should have been 3</li>"
            "<li>A love letter to the boring monolith</li>"
            "<li>Why your Kafka cluster is just a queue that judges you</li>"
            "</ul>"
            "<p style='margin-top:24px;color:#888;font-size:13px'>"
            "You're getting this because you signed up in 2021. "
            "<a href='#'>Read online</a> · <a href='#'>Unsubscribe</a></p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_UPDATES"],
    },
    {
        "id": "demo-002",
        "thread_id": "demo-t-002",
        "subject": "Quick favor — can you review the Q3 roadmap before Thursday?",
        "sender": "Priya Nair <priya@yourstartup.com>",
        "date": "Today, 8:41 AM",
        "snippet": "I know it's tight but the board deck pulls from this. Even a skim + comments would unblock me.",
        "body": (
            "Hey,\n\nI know it's tight, but the board deck pulls directly from the "
            "Q3 roadmap doc. Could you review it before Thursday's sync? Even a skim "
            "with a few comments would unblock me.\n\nLink: docs.yourstartup.com/q3-roadmap"
            "\n\nThanks a million,\nPriya"
        ),
        "body_html": _html(
            "<p>Hey,</p>"
            "<p>I know it's tight, but the board deck pulls directly from the "
            "<strong>Q3 roadmap doc</strong>. Could you review it before "
            "<strong>Thursday's sync</strong>? Even a skim with a few comments "
            "would unblock me.</p>"
            "<p>Link: <a href='#'>docs.yourstartup.com/q3-roadmap</a></p>"
            "<p>Thanks a million,<br>Priya</p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
    },
    {
        "id": "demo-003",
        "thread_id": "demo-t-003",
        "subject": "Your receipt from Stripe — $49.00",
        "sender": "Stripe <receipts@stripe.com>",
        "date": "Yesterday, 11:20 PM",
        "snippet": "Receipt #2847-1043 for your monthly subscription. Amount charged: $49.00.",
        "body": (
            "Receipt #2847-1043\n\nMonthly subscription — Pro plan\nAmount charged: "
            "$49.00\nCard: Visa ending 4242\n\nThis is an automated receipt."
        ),
        "body_html": _html(
            "<p style='color:#666'>Receipt #2847-1043</p>"
            "<table style='border-collapse:collapse;margin:12px 0'>"
            "<tr><td style='padding:4px 24px 4px 0'>Monthly subscription — Pro plan</td>"
            "<td style='padding:4px 0'><strong>$49.00</strong></td></tr>"
            "<tr><td style='padding:4px 24px 4px 0;color:#888'>Card</td>"
            "<td style='padding:4px 0;color:#888'>Visa ending 4242</td></tr>"
            "</table>"
            "<p style='color:#888;font-size:13px'>This is an automated receipt.</p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_UPDATES"],
    },
    {
        "id": "demo-004",
        "thread_id": "demo-t-004",
        "subject": "Exciting Senior Staff Engineer opportunity — perfect fit!!!",
        "sender": "Brad from TalentForge <brad@talentforge-recruiting.io>",
        "date": "Yesterday, 4:15 PM",
        "snippet": "Hi there! I came across your profile and I think you'd be a PERFECT fit for a rocketship...",
        "body": (
            "Hi there!\n\nI came across your profile and I think you'd be a PERFECT "
            "fit for a rocketship Series B company that's changing the world with AI. "
            "Competitive comp, unlimited PTO, free snacks!\n\nAre you open to a quick "
            "15-min call this week?\n\nBest,\nBrad"
        ),
        "body_html": _html(
            "<p>Hi there!</p>"
            "<p>I came across your profile and I think you'd be a <strong>PERFECT "
            "fit</strong> for a rocketship Series B company that's changing the world "
            "with AI. Competitive comp, unlimited PTO, free snacks!</p>"
            "<p>Are you open to a quick 15-min call this week?</p>"
            "<p>Best,<br>Brad</p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
    },
    {
        "id": "demo-005",
        "thread_id": "demo-t-005",
        "subject": "PR #318 needs your review — auth refactor",
        "sender": "GitHub <notifications@github.com>",
        "date": "Today, 9:12 AM",
        "snippet": "marcus-dev requested your review on #318: Refactor auth middleware to use short-lived tokens.",
        "body": (
            "marcus-dev requested your review on:\n\n#318 Refactor auth middleware "
            "to use short-lived tokens\n\n+412 −189 across 14 files. Tests passing.\n\n"
            "View pull request: github.com/yourstartup/api/pull/318"
        ),
        "body_html": _html(
            "<p><strong>marcus-dev</strong> requested your review on:</p>"
            "<p style='font-size:16px'>#318 Refactor auth middleware to use "
            "short-lived tokens</p>"
            "<p style='color:#666'>+412 −189 across 14 files · "
            "<span style='color:#1a7f37'>✓ Tests passing</span></p>"
            "<p><a href='#'>View pull request →</a></p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_UPDATES"],
    },
    {
        "id": "demo-006",
        "thread_id": "demo-t-006",
        "subject": "Re: Onboarding issue — our team is blocked",
        "sender": "Dana Whitfield <dana@acmecorp.com>",
        "date": "Today, 6:30 AM",
        "snippet": "Following up — we still can't import users via the API. This is blocking our rollout to 200 seats.",
        "body": (
            "Hi,\n\nFollowing up on my message from Monday — we still can't import "
            "users via the bulk API (getting a 422 on the /users endpoint). This is "
            "now blocking our rollout to 200 seats and my CTO is asking for an ETA.\n\n"
            "Can someone take a look today?\n\nThanks,\nDana\nVP Eng, AcmeCorp"
        ),
        "body_html": _html(
            "<p>Hi,</p>"
            "<p>Following up on my message from Monday — we still can't import users "
            "via the bulk API (getting a <code>422</code> on the <code>/users</code> "
            "endpoint). This is now <strong>blocking our rollout to 200 seats</strong> "
            "and my CTO is asking for an ETA.</p>"
            "<p>Can someone take a look today?</p>"
            "<p>Thanks,<br>Dana<br><span style='color:#888'>VP Eng, AcmeCorp</span></p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
    },
    {
        "id": "demo-007",
        "thread_id": "demo-t-007",
        "subject": "You're invited: Postgres Performance Webinar (Thurs 2pm PT)",
        "sender": "DataDepth Events <events@datadepth.io>",
        "date": "Yesterday, 1:00 PM",
        "snippet": "Join our deep-dive on query planning and index strategy. RSVP to save your seat.",
        "body": (
            "Join our deep-dive on Postgres query planning and index strategy with "
            "guest speaker from the core team.\n\nThursday, 2:00 PM PT · Free · "
            "Recording sent to registrants.\n\nRSVP: datadepth.io/webinar"
        ),
        "body_html": _html(
            "<h3 style='margin:0 0 8px'>Postgres Performance Webinar</h3>"
            "<p>A deep-dive on query planning and index strategy with a guest "
            "speaker from the core team.</p>"
            "<p><strong>Thursday, 2:00 PM PT</strong> · Free · Recording sent to "
            "registrants.</p>"
            "<p><a href='#'>RSVP to save your seat →</a></p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_UPDATES"],
    },
    {
        "id": "demo-008",
        "thread_id": "demo-t-008",
        "subject": "Following up on our investment conversation",
        "sender": "Lena Cho <lena@northpeak.vc>",
        "date": "Today, 7:50 AM",
        "snippet": "Loved the demo last week. Could we get 30 minutes next week to talk through the metrics?",
        "body": (
            "Hi,\n\nReally enjoyed the demo last week — the retention numbers stuck "
            "with me. Could we grab 30 minutes next week to walk through the metrics "
            "in more detail? I'd love to bring a partner along.\n\nBest,\nLena\n"
            "NorthPeak Ventures"
        ),
        "body_html": _html(
            "<p>Hi,</p>"
            "<p>Really enjoyed the demo last week — the retention numbers stuck with "
            "me. Could we grab <strong>30 minutes next week</strong> to walk through "
            "the metrics in more detail? I'd love to bring a partner along.</p>"
            "<p>Best,<br>Lena<br><span style='color:#888'>NorthPeak Ventures</span></p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
    },
    {
        "id": "demo-009",
        "thread_id": "demo-t-009",
        "subject": "[Reminder] Submit your expense report by end of month",
        "sender": "Finance Bot <noreply@yourstartup.com>",
        "date": "Yesterday, 9:00 AM",
        "snippet": "Automated reminder: your expense report for this month is due in 3 days.",
        "body": (
            "This is an automated reminder. Your expense report for this month is due "
            "in 3 days. Submit at: expenses.yourstartup.com\n\nDo not reply to this "
            "message."
        ),
        "body_html": _html(
            "<p>This is an automated reminder. Your expense report for this month is "
            "due in <strong>3 days</strong>.</p>"
            "<p>Submit at: <a href='#'>expenses.yourstartup.com</a></p>"
            "<p style='color:#888;font-size:13px'>Do not reply to this message.</p>"
        ),
        "label_ids": ["INBOX", "UNREAD", "CATEGORY_UPDATES"],
    },
]


# ── Seed history ────────────────────────────────────────────────────────────
# Pre-populates analytics + sender reputation so the dashboard isn't empty on
# first run and the very first card shows a "you usually archive this" hint.
# Reputation needs >=3 records from the same sender at >=70% agreement to fire.

def _seed_records() -> list[dict]:
    now = datetime.now()
    records: list[dict] = []

    def add(days_ago: float, hour: int, sender: str, subject: str, action: str,
            draft: str = None):
        ts = (now - timedelta(days=days_ago)).replace(
            hour=hour, minute=17, second=0, microsecond=0
        )
        records.append({
            "id": f"seed-{len(records)}",
            "thread_id": f"seed-t-{len(records)}",
            "subject": subject,
            "sender": sender,
            "date": ts.strftime("%a, %d %b %Y %H:%M"),
            "body": subject,
            "action": action,
            "draft_body": draft,
            "saved_at": ts.isoformat(),
            SEED_TAG: True,
        })

    # The newsletter you always archive -> drives a reputation suggestion on demo-001
    news = "The Overengineered Weekly <newsletter@overengineered.dev>"
    for d in (1, 8, 15, 22):
        add(d, 7, news, "The Overengineered Weekly — back issue", "archive")

    # Stripe receipts you always file under Finance -> reputation on demo-003
    stripe = "Stripe <receipts@stripe.com>"
    for d in (5, 35, 65):
        add(d, 23, stripe, "Your receipt from Stripe", "label:Label_Finance")

    # Recruiters you always archive (domain-level signal)
    for i, d in enumerate((2, 3, 6, 9, 12)):
        add(d, 16, f"Recruiter {i} <r{i}@talentforge-recruiting.io>",
            "Exciting opportunity!!!", "archive")

    # A spread of real triage work so the analytics charts look lived-in
    sample = [
        ("Marcus <marcus@yourstartup.com>", "Re: deploy pipeline", "mark-read"),
        ("Dana Whitfield <dana@acmecorp.com>", "Re: onboarding", "draft",
         "Hi Dana, looking into the 422 now — will have an ETA by EOD."),
        ("Lena Cho <lena@northpeak.vc>", "Intro call", "draft",
         "Thanks Lena! Tuesday 10am PT works on my end."),
        ("GitHub <notifications@github.com>", "PR review", "skip"),
        ("Priya Nair <priya@yourstartup.com>", "Re: roadmap", "mark-read"),
        ("DataDepth Events <events@datadepth.io>", "Webinar", "label:Label_ReadLater"),
        ("Finance Bot <noreply@yourstartup.com>", "Expense reminder", "archive"),
        ("Customer <ops@bigco.com>", "Renewal question", "draft",
         "Happy to help with the renewal — sending options over now."),
    ]
    # scatter them across the last two weeks at plausible working hours
    for i in range(34):
        sender, subj, *rest = sample[i % len(sample)]
        action = rest[0]
        draft = rest[1] if len(rest) > 1 else None
        add(i % 13, 9 + (i % 8), sender, f"{subj} ({i})", action, draft)

    return records


def ensure_seeded() -> None:
    """Write seed history + starter rules once, if not already seeded."""
    DATA_DIR.mkdir(exist_ok=True)

    if not RULES_FILE.exists():
        with open(RULES_FILE, "w", encoding="utf-8") as f:
            json.dump(SEED_RULES, f, indent=2, ensure_ascii=False)

    if SEEDED_MARKER.exists():
        return
    # Migration: an install seeded before the marker existed already has seed
    # records — adopt the marker instead of re-seeding (which would duplicate them).
    if HISTORY_FILE.exists():
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            if any(SEED_TAG in line for line in f):
                SEEDED_MARKER.touch()
                return
    with open(HISTORY_FILE, "a", encoding="utf-8") as f:
        for rec in _seed_records():
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    SEEDED_MARKER.touch()


def reset() -> None:
    """Remove all demo-seeded records and clear in-session state."""
    if HISTORY_FILE.exists():
        kept = []
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            for line in f:
                if line.strip() and SEED_TAG not in line:
                    kept.append(line.rstrip("\n"))
        atomicio.write_text(HISTORY_FILE, "\n".join(kept) + "\n" if kept else "")
    # Also clear snoozes and streak days so "reset" is a true first-run look.
    import snooze
    import streaks
    snooze.clear_all()
    streaks.clear_all()
    SEEDED_MARKER.unlink(missing_ok=True)  # force a reseed
    ensure_seeded()


# ── Keyless demo AI ─────────────────────────────────────────────────────────
# A deterministic, context-aware stand-in for a real LLM so "Discuss & Draft"
# works offline. It reads the email out of the prompt and responds usefully --
# a tight summary by default, a tailored draft when asked.

_DRAFT_TRIGGERS = re.compile(
    r"\b(draft|reply|respond|write|answer|compose|send)\b", re.I
)


def _parse_email(messages: list[dict]) -> dict:
    """Pull the current email's sender/subject/body out of the system prompt."""
    blob = ""
    for m in messages:
        if m.get("role") == "system":
            blob = m.get("content", "")
            break
    sender = re.search(r"From:\s*(.+)", blob)
    subject = re.search(r"Subject:\s*(.+)", blob)
    body = re.search(r"Subject:.*?\n\n(.*?)\n--- End of email ---", blob, re.S)
    sender_name = (sender.group(1).strip() if sender else "there").split("<")[0]
    sender_name = sender_name.strip().strip('"') or "there"
    first_name = sender_name.split()[0] if sender_name != "there" else "there"
    return {
        "sender_name": sender_name,
        "first_name": first_name,
        "subject": subject.group(1).strip() if subject else "",
        "body": (body.group(1).strip() if body else ""),
    }


def demo_reply(messages: list[dict]) -> str:
    """Generate a useful, deterministic reply without calling any API."""
    user_msg = ""
    for m in reversed(messages):
        if m.get("role") == "user":
            user_msg = m.get("content", "")
            break

    # The AI-suggest path uses a different prompt and expects a JSON action.
    if "--- Email to triage ---" in user_msg:
        return _demo_suggest(user_msg)

    email = _parse_email(messages)
    text = f"{email['subject']} {email['body']}".lower()

    wants_draft = bool(_DRAFT_TRIGGERS.search(user_msg))

    if wants_draft:
        return _draft_for(email, text)

    # Otherwise: a crisp triage summary + recommendation.
    return _summary_for(email, text)


def _demo_suggest(user_msg: str) -> str:
    """Deterministic triage suggestion as JSON, mirroring _summary_for's heuristics."""
    # The live prompt also contains the label guide. Classify only the email
    # section so words such as "invoice" inside a label description do not make
    # every demo message look like a financial record.
    text = user_msg.split("--- End email ---", 1)[0].lower()
    if any(w in text for w in ("receipt", "invoice", "charged", "$")):
        return json.dumps({
            "action": "label", "label_id": "Label_Finance", "label_name": "Finance",
            "reason": "Payment record belongs in Finance",
        })
    if any(w in text for w in ("unsubscribe", "newsletter", "issue #")):
        action, reason = "archive", "Newsletter — informational, no action needed"
    elif any(w in text for w in ("receipt", "invoice", "charged", "$")):
        action, reason = "label", "Payment receipt — file under Finance"
    elif any(w in text for w in ("opportunity", "recruiting", "rocketship", "perfect fit")):
        action, reason = "archive", "Cold recruiter pitch — low signal"
    elif any(w in text for w in ("blocked", "blocking", "422", "can't", "broken", "down")):
        action, reason = "reply", "Customer blocked — time-sensitive, reply today"
    elif any(w in text for w in ("review", "pull request", "roadmap", "feedback")):
        action, reason = "reply", "Teammate waiting on your review"
    elif any(w in text for w in ("webinar", "invite", "rsvp", "event")):
        action, reason = "snooze", "Event invite — decide later"
    elif any(w in text for w in ("investment", "partner", "metrics", "vc")):
        action, reason = "reply", "Investor follow-up — worth a fast turnaround"
    else:
        action, reason = "skip", "Unclear — leave the decision for later"
    return json.dumps({"action": action, "reason": reason})


def _summary_for(email: dict, text: str) -> str:
    lines = ["**What it is:** "]
    if any(w in text for w in ("unsubscribe", "newsletter", "issue #")):
        lines[0] += "A newsletter — informational, no action needed."
        rec = "Archive (you've archived this sender before)."
    elif any(w in text for w in ("receipt", "invoice", "charged", "$")):
        lines[0] += "A payment receipt for your records."
        rec = "Label it Finance — no reply needed."
    elif any(w in text for w in ("opportunity", "recruiting", "rocketship", "perfect fit")):
        lines[0] += "A cold recruiter pitch."
        rec = "Archive — low signal, generic outreach."
    elif any(w in text for w in ("blocked", "blocking", "422", "can't", "broken", "down")):
        lines[0] += "A customer is blocked and escalating — time-sensitive."
        rec = "Reply today with an ETA. This is the highest-priority item here."
    elif any(w in text for w in ("review", "pr ", "pull request", "roadmap", "feedback")):
        lines[0] += "A teammate is waiting on your review to move forward."
        rec = "Reply with a quick yes/ETA so you stop being the blocker."
    elif any(w in text for w in ("webinar", "invite", "rsvp", "event")):
        lines[0] += "An event invitation."
        rec = "If interested, save it for later; otherwise archive."
    elif any(w in text for w in ("investment", "partner", "metrics", "vc")):
        lines[0] += "An investor wants a follow-up meeting."
        rec = "Reply to schedule — worth a fast turnaround."
    else:
        lines[0] += "A standard message that likely needs a short reply."
        rec = "Reply briefly or archive if it's FYI-only."

    deadline = ""
    for kw in ("today", "thursday", "tomorrow", "end of month", "this week", "3 days", "eod"):
        if kw in text:
            deadline = f"\n**Deadline:** mentions “{kw}” — don't let it slip."
            break

    return (
        f"{lines[0]}{deadline}\n**Suggested action:** {rec}\n\n"
        f"_(Demo AI — deterministic, no API key. Ask me to “draft a reply” "
        f"to see a tailored draft.)_"
    )


def _draft_for(email: dict, text: str) -> str:
    name = email["first_name"]

    if any(w in text for w in ("blocked", "blocking", "422", "can't", "eta")):
        body = (
            f"Hi {name},\n\nThanks for flagging this — sorry it's holding up your "
            f"rollout. I'm digging into the bulk import 422 now and will get you a "
            f"concrete ETA by end of day. If it's faster, happy to hop on a quick "
            f"call.\n\nBest,\n[Your name]"
        )
    elif any(w in text for w in ("roadmap", "review", "feedback", "thoughts")):
        body = (
            f"Hi {name},\n\nYep, I can get you comments before Thursday. I'll do a "
            f"focused pass on the priorities and flag anything that affects the board "
            f"deck. Expect notes by tomorrow afternoon.\n\nBest,\n[Your name]"
        )
    elif any(w in text for w in ("investment", "metrics", "partner", "30 minutes")):
        body = (
            f"Hi {name},\n\nGreat to hear the retention numbers landed. Next week "
            f"works well — would Tuesday or Wednesday at 10am PT suit you and your "
            f"partner? Happy to walk through the metrics in detail.\n\nBest,\n[Your name]"
        )
    elif any(w in text for w in ("webinar", "invite", "rsvp", "event")):
        body = (
            f"Hi {name},\n\nThanks for the invite — the topic's right up my alley. "
            f"I'll plan to attend, and if I can't make it live I'd appreciate the "
            f"recording.\n\nBest,\n[Your name]"
        )
    elif any(w in text for w in ("opportunity", "recruiting", "perfect fit")):
        body = (
            f"Hi {name},\n\nAppreciate you reaching out. I'm happy where I am right "
            f"now, so I'll pass — but feel free to keep me in mind for the future.\n\n"
            f"Best,\n[Your name]"
        )
    else:
        body = (
            f"Hi {name},\n\nThanks for the note — got it. I'll follow up shortly "
            f"with next steps.\n\nBest,\n[Your name]"
        )

    return f"[DRAFT]{body}[/DRAFT]"
