#!/usr/bin/env python3
"""One-time OAuth setup script. Run this once to generate token.json."""
import sys
import os

sys.path.insert(0, os.path.dirname(__file__))

from auth import get_credentials
from googleapiclient.discovery import build


def main():
    print("Starting Gmail OAuth flow...")
    creds = get_credentials(interactive=True)
    service = build("gmail", "v1", credentials=creds)
    results = service.users().labels().list(userId="me").execute()
    labels = results.get("labels", [])
    print(f"\nAuth successful! Found {len(labels)} labels:")
    for label in labels:
        print(f"  [{label['id']}] {label['name']}")
    print("\ntoken.json has been saved. You're ready to run the app.")


if __name__ == "__main__":
    main()
