import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image

SCRIPT = Path(__file__).resolve().parents[3] / "makerworld-publish_wf" / "scripts" / "check_artifacts.py"

spec = importlib.util.spec_from_file_location("check_artifacts", SCRIPT)
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)


class PublishPreflightTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.text = Path(folder.name) / "text"
        self.text.mkdir()
        for i in range(5):
            size = (24, 32) if i == 4 else (32, 24)
            Image.new("RGB", size, (i * 40, 0, 60)).save(self.text / f"{i}.png")
        self.plan = {
            "images": [{"slot": "real_life", "files": ["0.png", "1.png", "2.png"]},
                       {"slot": "print_profile", "files": ["0.png"]},
                       {"slot": "web_cover", "files": ["3.png"]},
                       {"slot": "app_cover", "files": ["4.png"]}],
            "model": {"title": "Reel", "description": "Approved model", "category": "Organizers"},
            "profile": {"title": "One plate", "description": "Print both halves."},
            "community": {"text": "Share your Make!"},
        }

    def test_explicit_files_without_package_or_scad_pass_availability(self):
        result = preflight.check(self.text, self.plan)
        self.assertEqual(set(result), {"studio", "covers", "listing"})
        self.assertTrue(all(item["status"] == "available" for item in result.values()))
        self.assertFalse((self.text / "Upload plan.json").exists())

    def test_partial_repair_preserves_other_destinations(self):
        (self.text / "Upload plan.json").write_text(json.dumps(self.plan), encoding="utf8")
        (self.text / "4.png").unlink()
        result = preflight.check(self.text, {"community": self.plan["community"]})
        self.assertEqual(result["covers"]["workflow"], "makerworld-covers")
        self.assertEqual(result["covers"]["available"][0]["slot"], "web_cover")
        self.assertEqual(result["studio"]["status"], "available")
        self.assertEqual(result["listing"]["status"], "available")
        self.assertEqual(preflight.check(self.text, mobile=False, community=False)["covers"]["status"], "available")

    def test_changed_output_cannot_reuse_previous_pass(self):
        (self.text / "Upload plan.json").write_text(json.dumps(self.plan), encoding="utf8")
        (self.text / "Release handoff.json").write_text(json.dumps({
            "files": [{"path": "3.png", "sha256": "a" * 64}]
        }), encoding="utf8")
        result = preflight.check(self.text, community=False)
        self.assertIn("Changed since handoff", result["covers"]["review"][0])
        self.assertEqual(result["covers"]["workflow"], "makerworld-covers")
        selected = {"images": [{"slot": "web_cover", "files": ["3.png"]}]}
        self.assertEqual(preflight.check(self.text, selected, community=False)["covers"]["status"], "available")

    def test_changed_copy_cannot_be_hidden_by_old_plan(self):
        (self.text / "Upload plan.json").write_text(json.dumps(self.plan), encoding="utf8")
        (self.text / "Submission manifest.json").write_text(json.dumps({
            "model": {"description_file": "copy.txt"}
        }), encoding="utf8")
        (self.text / "copy.txt").write_text("Revised text", encoding="utf8")
        (self.text / "Release handoff.json").write_text(json.dumps({
            "files": [{"path": "copy.txt", "sha256": "a" * 64}]
        }), encoding="utf8")
        result = preflight.check(self.text, community=False)
        self.assertEqual(result["listing"]["status"], "review")
        self.assertEqual(result["covers"]["status"], "available")

    def test_duplicate_views_and_missing_copy_route_independently(self):
        self.plan["images"][0]["files"] = ["0.png", "0.png", "2.png"]
        self.plan["profile"]["description"] = ""
        result = preflight.check(self.text, self.plan)
        self.assertEqual(result["studio"]["workflow"], "makerworld-studio")
        self.assertEqual(result["listing"]["workflow"], "makerworld-listing")
        self.assertEqual(result["covers"]["status"], "available")

    def test_no_previous_outputs_routes_all_three(self):
        result = preflight.check(self.text / "new")
        self.assertEqual({item["workflow"] for item in result.values()},
                         {"makerworld-studio", "makerworld-covers", "makerworld-listing"})
