"""Read-only Betfair Exchange live football probe.

Place next to the existing betfair_quote_service.py on the VPS and run:
    python betfair_live_probe.py
"""
import json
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


def main():
    from betfair_quote_service import rpc

    try:
        snapshot = live_snapshot(rpc)
    except Exception as error:
        # Keep session tokens, endpoint configuration and upstream bodies out of the console.
        raise SystemExit(f"Betfair query failed ({type(error).__name__})") from None
    print(json.dumps(snapshot, ensure_ascii=True))


if __name__ == "__main__":
    main()
