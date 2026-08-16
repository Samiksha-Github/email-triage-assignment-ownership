# Contributing

Thanks for taking an interest in Email Triage.

## Set up a development environment

```bash
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt -r requirements-dev.txt
```

The application starts in demo mode when `backend/token.json` is absent, so Gmail
credentials are not required for UI or most backend work.

## Before opening a pull request

```bash
pytest
python -m compileall -q backend
node --check frontend/app.js
```

Keep changes focused and preserve the project's core trust boundary: AI may suggest
or draft, but user confirmation is required before Gmail is mutated. Never commit
OAuth tokens, client secrets, `.env`, or files under `data/`.

For visible UI changes, include before/after screenshots and verify keyboard focus,
the light theme, and a narrow viewport.

## Reporting security issues

Do not open a public issue for a credential leak or exploitable vulnerability. Follow
the process in [SECURITY.md](SECURITY.md).
