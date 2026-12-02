"""Read-only Betfair Exchange live football probe.

Place next to the existing betfair_quote_service.py on the VPS and run:
    python betfair_live_probe.py
"""
import argparse
import json
import os
import time
from urllib.request import Request, urlopen
from datetime import datetime, timezone

CATALOGUE_REQUEST = {
    "filter": {"eventTypeIds": ["1"], "inPlayOnly": True, "marketTypeCodes": ["MATCH_ODDS"]},
    "marketProjection": ["EVENT", "COMPETITION"],
    "maxResults": 100,
}


def live_snapshot(rpc):
    markets = rpc("listMarketCatalogue", CATALOGUE_REQUEST)
    if not isinstance(markets, list):
        raise ValueError("Betfair did not return a market catalogue")
    matches = {}
    for market in markets:
        event = market.get("event") or {}
        event_id = str(event.get("id") or "")
        name = event.get("name")
        if not event_id.isascii() or not event_id.isdecimal() or not isinstance(name, str) or not name.strip():
            continue
        competition = (market.get("competition") or {}).get("name")
        matches[event_id] = {
            "eventId": event_id,
            "name": name.strip(),
            "competition": competition,
            "scheduledAt": event.get("openDate"),
        }
    return {
        "provider": "BETFAIR_EXCHANGE",
        "observedAt": datetime.now(timezone.utc).isoformat(),
        "atLimit": len(markets) >= CATALOGUE_REQUEST["maxResults"],
        "liveMatches": list(matches.values()),
    }


def publish(snapshot, secret):
    request = Request(
        "https://mbrain-tracker.vercel.app/api/betmatrix-live",
        data=json.dumps(snapshot).encode("utf-8"),
        headers={"Authorization": "Bearer " + secret, "Content-Type": "application/json"},
        method="POST",
    )
    with urlopen(request, timeout=12) as response:
        if json.load(response).get("success") is not True:
            raise ValueError("Snapshot rejected")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true", help="Send a snapshot once per minute")
    publish_enabled = parser.parse_args().publish
    secret = os.environ.get("BETMATRIX_LIVE_PUSH_SECRET")
    if publish_enabled and not secret:
        parser.error("Set BETMATRIX_LIVE_PUSH_SECRET before publishing")

    from betfair_quote_service import rpc

    while True:
        try:
            snapshot = live_snapshot(rpc)
            if not publish_enabled:
                print(json.dumps(snapshot, ensure_ascii=True))
                return
            publish(snapshot, secret)
            print(f"{snapshot['observedAt']} | {len(snapshot['liveMatches'])} partite pubblicate", flush=True)
        except Exception as error:
            message = f"Betfair live unavailable ({type(error).__name__})"
            if not publish_enabled:
                raise SystemExit(message) from None
            print(message, flush=True)
        time.sleep(60)


if __name__ == "__main__":
    main()
