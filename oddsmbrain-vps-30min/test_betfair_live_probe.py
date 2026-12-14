import unittest

from betfair_live_probe import live_snapshot


class BetfairLiveProbeTest(unittest.TestCase):
    def test_reads_only_live_football_and_deduplicates_events(self):
        def rpc(method, params):
            self.assertEqual(method, "listMarketCatalogue")
            self.assertEqual(params["filter"], {
                "eventTypeIds": ["1"], "inPlayOnly": True, "marketTypeCodes": ["MATCH_ODDS"],
            })
            event = {"id": "41", "name": "Kocaelispor v Serik Spor"}
            return [{"event": event}, {"event": event}, {"event": {"id": "invalid", "name": "x"}}]

        data = live_snapshot(rpc)
        self.assertEqual([match["eventId"] for match in data["liveMatches"]], ["41"])
        self.assertNotIn("minute", data["liveMatches"][0])

    def test_distinguishes_empty_catalogue_from_failure(self):
        self.assertEqual(live_snapshot(lambda *_: [])["liveMatches"], [])
        with self.assertRaises(ValueError):
            live_snapshot(lambda *_: {"error": "INVALID_SESSION_INFORMATION"})


if __name__ == "__main__":
    unittest.main()
