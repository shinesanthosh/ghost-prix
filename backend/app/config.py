"""Settings from the environment (and backend/.env). See .env.example."""

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} is not set. Copy backend/.env.example to backend/.env and fill it in.")
    return value


OPENF1_URL = _required("OPENF1_URL").rstrip("/")
MULTIVIEWER_URL = _required("MULTIVIEWER_URL").rstrip("/")
API_KEY = _required("API_KEY")
# browser origins allowed to call the API directly; empty when everything goes through the frontend server
CORS_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
