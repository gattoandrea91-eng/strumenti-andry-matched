# BetMatrix live

The dashboard uses Betfair as its list when a fresh snapshot is available. It links an
existing statistical fixture only when home and away names or known aliases agree,
the kickoff is within 45 minutes, and the link is unique in both directions. Fixtures
visible only on Betfair show no score, minute or RTG until statistics are linked.

1. Copy `betfair_live_probe.py` next to `betfair_quote_service.py` on the VPS. Run
   `python betfair_live_probe.py` first. Compare the event names with Betfair Live.
   This command queries Betfair in read-only mode and prints the catalogue.
2. Apply `supabase-betmatrix-live.sql` in the intended environment. This SQL creates
   one isolated snapshot record and an atomic replacement function. BetMatrix's
   service role can access it. The VPS never receives the database key.
3. Deploy the site and API. Configure a new random `BETMATRIX_LIVE_PUSH_SECRET`
   for the Vercel environment and the same value in the VPS runner environment.
   The production endpoint is fixed to `mbrain-tracker.vercel.app`.
4. Run `python betfair_live_probe.py --publish` on the VPS. Confirm that
   `GET /api/betmatrix-live` reports `BETFAIR_EXCHANGE` and that the dashboard
   includes a match absent from ESPN. If publication stops, the snapshot expires
   after three minutes and the site resumes using the existing list.

The Telegram scanner continues to use its existing endpoint and criteria. No signal,
balance or recap table is modified by this feed.
