"""Offline registry parsing tests with synthetic CA/OR/TX fixtures."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import registry  # noqa: E402

HEADER = (
    "Data broker name:,Doing business as,Data broker primary website:,"
    "Primary contact email,"
    "Website where consumers can exercise their CA Consumer Privacy Act rights,"
    "Regulated by the Federal Fair Credit Reporting Act (FCRA):\n"
)
CA_CSV = HEADER + (
    "Acme Data,,https://shared.example,privacy@shared.example,https://shared.example/privacy,No\n"
    "Other Broker,,https://shared.example,privacy@shared.example,https://shared.example/privacy,No\n"
    "Acme Data,,https://acme-other.example,privacy@acme-other.example,https://acme-other.example/privacy,Yes\n"
)


def snapshot(state, name, website):
    return json.dumps({
        "brokers": {f"{state}-1": {"name": name, "website": website,
                                   "source": f"{state}-registry",
                                   "email": "privacy@example.invalid"}},
        "sources": {state: {"captured": "2026-01-01", "page": "https://example.invalid"}},
    })


class RegistryTests(unittest.TestCase):
    def test_ca_parse_keeps_shared_domain_and_unique_ids(self):
        recs = registry.parse(CA_CSV)
        self.assertEqual(len(recs), 3)
        self.assertEqual(len({r["id"] for r in recs}), 3)
        self.assertEqual({r["name"] for r in recs}, {"Acme Data", "Other Broker"})

    def test_refresh_all_includes_ca(self):
        with tempfile.TemporaryDirectory() as td:
            cache = Path(td) / "cache.json"
            result = registry.refresh_all(cache, include_snapshots=True, fetched={
                "ca": CA_CSV,
                "or": snapshot("or", "Oregon Broker", "https://or.example"),
                "tx": snapshot("tx", "Texas Broker", "https://tx.example"),
            })
            self.assertEqual(result["sources"]["ca"]["parsed"], 3)
            self.assertEqual(result["total"], 5)
            cached = json.loads(cache.read_text())
            self.assertEqual(len({r["id"] for r in cached}), 5)
            self.assertTrue(any(r["jurisdictions"] == ["US-CA"] for r in cached))

    def test_snapshots_off_by_default(self):
        with tempfile.TemporaryDirectory() as td:
            cache = Path(td) / "cache.json"
            result = registry.refresh_all(cache, fetched={
                "ca": CA_CSV,
                "or": snapshot("or", "Oregon Broker", "https://or.example"),
                "tx": snapshot("tx", "Texas Broker", "https://tx.example"),
            })
            self.assertEqual(result["total"], 3)
            self.assertIn("off by default", result["sources"]["or"]["note"])

    def test_portals_list_oregon_and_texas(self):
        self.assertEqual({p["jurisdiction"] for p in registry.portals()},
                         {"US-VT", "US-OR", "US-TX"})

    def test_routine_refresh_keeps_imported_snapshots(self):
        with tempfile.TemporaryDirectory() as td:
            cache = Path(td) / "cache.json"
            registry.refresh_all(cache, include_snapshots=True, fetched={
                "ca": CA_CSV,
                "or": snapshot("or", "Oregon Broker", "https://or.example"),
                "tx": snapshot("tx", "Texas Broker", "https://tx.example"),
            })
            before = json.loads(cache.read_text())
            result = registry.refresh_all(cache, fetched={"ca": CA_CSV})
            self.assertEqual(result["total"], 5)
            self.assertEqual(json.loads(cache.read_text()), before)

    def test_snapshot_pinned_and_sha256_checked(self):
        self.assertIn(registry.SNAPSHOT_COMMIT, registry.SNAPSHOT_URL)
        self.assertNotIn("/main/", registry.SNAPSHOT_URL)
        with self.assertRaises(ValueError):
            registry.verify_snapshot(b"not the pinned snapshot")

    def test_drop_count_is_california_only(self):
        recs = registry.parse(CA_CSV) + registry.parse_snapshot(
            snapshot("or", "Oregon Broker", "https://or.example"), "or")
        self.assertEqual(len(recs), 4)
        self.assertEqual(len(registry.ca_records(recs)), 3)

    def test_snapshot_contacts_marked_unverified(self):
        recs = registry.parse_snapshot(
            snapshot("tx", "Texas Broker", "https://tx.example"), "tx")
        self.assertTrue(recs[0]["contact_unverified"])
        self.assertIn("UNVERIFIED", recs[0]["optout"]["notes"])
        self.assertIn("broker's own site first", recs[0]["optout"]["notes"])


if __name__ == "__main__":
    unittest.main()
