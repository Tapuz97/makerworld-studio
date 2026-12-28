import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class PlanTests(unittest.TestCase):
    def test_build_preserves_copy_and_does_not_replace_an_existing_plan(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / "Submission manifest.json"
            manifest.write_text(json.dumps({
                "model": {"name": "Reel", "category": "Tools > Organizers", "tags": ["spool"],
                          "description_file": "model_titleDescription.txt"},
                "print_profiles": [{"name": "Pair", "file": "../stl3mf/Pair.3mf",
                                    "description_file": "print_profile_titleDescription.txt"}],
                "community": {"inline_text": "Wind it up! 🧵"},
                "assets": [{"slot": "real_life", "path": "../Images/a.jpg"},
                           {"slot": "real_life", "path": "../Images/b.jpg"},
                           {"slot": "community", "path": "../Images/post.jpg"}],
            }), encoding="utf8")
            (root / "model_titleDescription.txt").write_text("Title: Reel\n\nDescription:\n## Reel\n- **Small**", encoding="utf8")
            (root / "print_profile_titleDescription.txt").write_text("Title: Pair\n\nDescription:\nPrint both.", encoding="utf8")
            command = [sys.executable, str(Path(__file__).parents[1] / "build_upload_plan.py"), str(manifest), "--write"]
            subprocess.run(command, check=True, capture_output=True)
            target = root / "Upload plan.json"
            original = target.read_bytes()
            plan = json.loads(original)
            self.assertEqual(plan["model"]["category"], "Organizers")
            self.assertTrue(plan["model"]["richText"])
            self.assertEqual(plan["model"]["communityPost"], "Wind it up! 🧵")
            self.assertEqual(len(plan["images"]), 1)
            self.assertEqual(len(plan["images"][0]["files"]), 2)
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
            self.assertEqual(target.read_bytes(), original)
