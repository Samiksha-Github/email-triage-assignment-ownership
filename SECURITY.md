# Security policy

## Scope

Email Triage is a single-user local application. Its FastAPI server has no
application-level authentication and must remain bound to localhost. It is not
designed to be deployed as a public web service.

The Gmail OAuth token can read and modify mail and create drafts. The application
never sends mail automatically, but anyone who obtains the token may be able to act
on the connected account.

## Protecting local secrets

- Never commit `.env`, `backend/token.json`, `backend/client_secret.json`, or `data/`.
- Do not expose port `8080` through a public tunnel or permissive firewall rule.
- Use Ollama when email content must not be sent to a cloud AI provider.
- Revoke exposed OAuth access from
  [Google Account permissions](https://myaccount.google.com/permissions), rotate any
  exposed AI keys, and remove the leaked material from Git history.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting feature on this repository. Include the
affected revision, reproduction steps, impact, and any suggested mitigation. Please
avoid accessing email or credentials that do not belong to you.

Security fixes are applied to the latest revision on the default branch.
