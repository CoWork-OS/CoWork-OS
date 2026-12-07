"""Hermetic smoke coverage for the bundled CLI, using synthetic subjects only."""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


CLI = Path(__file__).resolve().parents[1] / "scripts" / "pdd.py"


class CliSmokeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = Path(self.temp.name) / "state"
        # Inherit only executable/system paths; never use operator credentials or config.
        self.env = {key: os.environ[key] for key in ("PATH", "SYSTEMROOT") if key in os.environ}
        self.env.update(PDD_DATA_DIR=str(self.data), COWORK_HOME=self.temp.name,
                        PYTHONDONTWRITEBYTECODE="1", PYTHONNOUSERSITE="1")

    def run_cli(self, *args, succeeds=True):
        result = subprocess.run([sys.executable, str(CLI), *args], env=self.env,
                                cwd=self.temp.name, text=True, capture_output=True, timeout=20)
        if succeeds:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout)
        return result

    def intake(self, authorized=True):
        args = ["intake", "--full-name", "Synthetic Audit Subject", "--email", "audit@example.invalid"]
        if authorized:
            args.append("--consent")
        return json.loads(self.run_cli(*args).stdout)

    def test_planning_requires_recorded_consent(self):
        subject = self.intake(authorized=False)
        for args in (("plan", subject["subject_id"]),
                     ("record", subject["subject_id"], "spokeo", "found")):
            result = self.run_cli(*args, succeeds=False)
            self.assertIn("no recorded authorization", result.stderr.lower())
        self.assertFalse((self.data / "subjects" / subject["subject_id"] / "ledger.json").exists())

    def test_subjects_are_opaque_and_isolated(self):
        first, second = self.intake(), self.intake()
        self.assertRegex(first["subject_id"], r"^sub_[0-9a-f]{10}$")
        self.assertNotEqual(first["subject_id"], second["subject_id"])
        for subject in (first, second):
            dossier = self.data / "subjects" / subject["subject_id"] / "dossier.json"
            self.assertEqual(json.loads(dossier.read_text())["identity"]["full_name"], "Synthetic Audit Subject")

    def test_invalid_transition_does_not_claim_removal(self):
        subject = self.intake()["subject_id"]
        self.run_cli("record", subject, "spokeo", "confirmed_removed", succeeds=False)
        self.assertFalse((self.data / "subjects" / subject / "ledger.json").exists())

    def test_recorded_finding_persists_with_audit_receipt(self):
        subject = self.intake()["subject_id"]
        result = json.loads(self.run_cli("record", subject, "spokeo", "found", "--found", "true").stdout)
        self.assertEqual(result["state"], "found")
        directory = self.data / "subjects" / subject
        self.assertEqual(json.loads((directory / "ledger.json").read_text())["spokeo"]["state"], "found")
        receipts = [json.loads(line) for line in (directory / "audit.jsonl").read_text().splitlines()]
        self.assertTrue(receipts)
        self.assertNotIn("Synthetic Audit Subject", json.dumps(receipts))

    def run_cdp(self, *args, platform="darwin", debugger_urls=(None,)):
        # Exercise CLI routing without launching the operator's browser or probing a real port.
        with mock.patch.object(sys, "path", [str(CLI.parent), *sys.path]):
            import pdd
        output = StringIO()
        with (
            mock.patch.object(sys, "platform", platform),
            mock.patch.dict(os.environ, self.env, clear=True),
            mock.patch.object(tempfile, "tempdir", self.temp.name),
            mock.patch.object(pdd.cdp, "endpoint_status", side_effect=debugger_urls),
            mock.patch.object(pdd.cdp, "find_browser", return_value=sys.executable),
            mock.patch.object(pdd.cdp.subprocess, "Popen", return_value=mock.Mock(pid=123)) as popen,
            redirect_stdout(output),
        ):
            pdd.main(["cdp", *args])
        return json.loads(output.getvalue()), popen

    def test_cdp_signed_in_profiles_keep_the_system_keychain(self):
        default, _ = self.run_cdp("--print")
        self.assertEqual(Path(default["profile"]), Path(self.temp.name) / "chrome-debug")
        self.assertNotIn("--use-mock-keychain", default["command"])
        custom = Path(self.temp.name) / "signed-in"
        result, popen = self.run_cdp("--profile", str(custom),
                                     debugger_urls=(None, {"Browser": "Chrome"}))
        self.assertEqual(Path(result["profile"]), custom)
        self.assertTrue(result["running"])
        self.assertNotIn("--use-mock-keychain", popen.call_args.args[0])

    def test_cdp_mock_keychain_always_uses_a_fresh_disposable_profile(self):
        printed, _ = self.run_cdp("--mock-keychain", "--print")
        launched, popen = self.run_cdp("--mock-keychain", debugger_urls=(None, {"Browser": "Chrome"}))
        self.assertIn("--use-mock-keychain", printed["command"])
        self.assertIn("--use-mock-keychain", popen.call_args.args[0])
        profiles = {Path(result["profile"]) for result in (printed, launched)}
        self.assertEqual(len(profiles), 2)
        for profile in profiles:
            self.assertTrue(profile.is_dir())
            self.assertEqual(profile.parent, Path(self.temp.name))
            self.assertNotEqual(profile.name, "chrome-debug")
        self.assertIn("Use test data only", " ".join(launched["next"]))

    def test_cdp_mock_keychain_rejects_an_existing_profile(self):
        result = self.run_cli("cdp", "--mock-keychain", "--profile", self.temp.name, succeeds=False)
        self.assertIn("not allowed with argument", result.stderr)

    def test_cdp_mock_keychain_rejects_other_platforms_and_an_occupied_port(self):
        with self.assertRaisesRegex(SystemExit, "only available for macOS"):
            self.run_cdp("--mock-keychain", platform="linux")
        with self.assertRaisesRegex(SystemExit, "already listening on port"):
            self.run_cdp("--mock-keychain", debugger_urls=({"Browser": "Chrome"},))


if __name__ == "__main__":
    unittest.main()
