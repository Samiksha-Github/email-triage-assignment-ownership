# Gmail label guide

This file tells the AI what each of your Gmail labels means, so its suggestions match
how *you* file mail rather than a generic guess.

**This is an example.** Copy it to `LABEL_GUIDE.local.md` and describe your own labels
there. The app prefers the local file when it exists, and `LABEL_GUIDE.local.md` is
gitignored — so your real taxonomy stays out of version control.

```bash
cp LABEL_GUIDE.md LABEL_GUIDE.local.md
```

## How it works

- Each label is a level-two heading (`##`); the text under it is the description.
- Heading names must match Gmail exactly, including parent paths separated by `/`.
- A leading `1 - `, `2 - ` … prefix makes a top-level label reachable with the matching
  number key while you triage. The numbers are ignored when matching descriptions, so
  renaming `3 - Receipts` to `4 - Receipts` won't break its entry.
- Labels that exist in Gmail but aren't described here still work; the AI just has less
  to go on, so describe the ones you care about.

Write descriptions the way you would explain the label to a new assistant: what belongs
there, and what looks similar but belongs somewhere else.

## 1 - Need action RN

Messages needing a concrete response, decision, payment, or submission soon. This is the
human follow-up queue, not passive information.

## 2 - Appointments

Confirmed or proposed appointments, bookings, interviews, and meetings with a useful date
or time attached.

## 3 - Important history

Durable records worth retrieving later that don't fit a more specific label.

## 3 - Important history/Travel

Travel confirmations and records: flights, trains, accommodation, itineraries, rental
cars, and trip correspondence.

## 4 - Career and jobs

Applications, recruiter conversations, interviews, offers, rejections, professional
networking, and other work-opportunity records.

## 5 - Money and bills

Invoices, bills, banking, taxes, subscriptions, payments, and account changes — anything
financial that needs attention or long-term retention.

## 5 - Money and bills/Promos

Marketing and offers from banks, payment providers, insurers, or stores. Use only when
the message may still be worth keeping.

## 6 - School and courses

Course updates, administrative notices, academic deadlines, and other messages from a
school or training provider.

## 7 - Hobby stuff

Leisure projects, interests, and activities that don't fit a more specific child label.

## 7 - Hobby stuff/Read later

Longer reads worth keeping for a quiet moment: articles, newsletters, and reference
links with no deadline attached.

## 8 - Security

Login alerts, password and recovery changes, verification codes, suspicious-activity
notices, and breach notifications.

## 9 - Random + orders

Orders, shipping and delivery updates, returns, purchase confirmations, and anything
else worth filing that has no better home.
