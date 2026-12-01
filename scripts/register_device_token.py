"""Register or update an ESP32 / simulator DEVICE_TOKEN hash in public.device_tokens.

Uses SUPABASE_SECRET_KEY (service-role key) server-side so raw device tokens
are hashed with SHA-256 before storage and never exposed via browser RLS.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path


def load_dotenv(env_path: Path) -> None:
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        os.environ.setdefault(key, val)


def main() -> int:
    root_dir = Path(__file__).resolve().parent.parent
    load_dotenv(root_dir / ".env")

    parser = argparse.ArgumentParser(description="Register DEVICE_TOKEN hash in Supabase device_tokens.")
    parser.add_argument("--node-id", default=os.getenv("DEVICE_NODE_ID", "node-01"))
    parser.add_argument("--token", default=os.getenv("DEVICE_TOKEN", ""))
    parser.add_argument("--description", default="Prototype node token")
    args = parser.parse_args()

    supabase_url = os.getenv("SUPABASE_URL", "").rstrip("/")
    secret_key = os.getenv("SUPABASE_SECRET_KEY", "")

    if not supabase_url or not secret_key:
        print("Error: SUPABASE_URL and SUPABASE_SECRET_KEY must be set in environment or .env", file=sys.stderr)
        return 1
    if not args.token:
        print("Error: DEVICE_TOKEN must be set in environment/.env or passed via --token", file=sys.stderr)
        return 1

    token_hash = hashlib.sha256(args.token.encode("utf-8")).hexdigest()
    endpoint = f"{supabase_url}/rest/v1/device_tokens?on_conflict=node_id"
    payload = json.dumps(
        {
            "node_id": args.node_id,
            "token_hash": token_hash,
            "enabled": True,
            "description": args.description,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "apikey": secret_key,
            "Authorization": f"Bearer {secret_key}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=representation",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            print(f"[register-token] Upserted token hash for node_id={args.node_id} (HTTP {resp.status})")
            print(body)
            return 0
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        print(f"[register-token] HTTP {exc.code}: {err_body}", file=sys.stderr)
        return 1
    except urllib.error.URLError as exc:
        print(f"[register-token] Network error: {exc.reason}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
