"""Synthetic source/asset contracts; no website or real project files are used."""

import copy
import importlib.util
from pathlib import Path
import tempfile
import unittest

from PIL import Image


VALIDATOR = Path(__file__).resolve().parents[1] / "validate_submission.py"
SPEC = importlib.util.spec_from_file_location("makerworld_submission_validator", VALIDATOR)
validator = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(validator)


class PhotoEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="makerworld-evidence-demo-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.sources = []
        self.edits = []
        for number in range(3):
            source = self.root / f"source-{number}.png"
            edit = self.root / f"edit-{number}.png"
            Image.new("RGB", (32, 24), (30 + number * 40, 60, 90)).save(source)
            Image.new("RGB", (32, 24), (40 + number * 40, 70, 100)).save(edit)
            self.sources.append({
                "id": f"P{number}", "path": source.name,
                "sha256": validator.digest(source), "angle": f"actual source view {number}",
            })
            self.edits.append({
                "id": f"edit-{number}", "path": edit.name, "slot": "real_life",
                "kind": "studio_edit", "source_photo_id": f"P{number}",
                "angle": f"actual source view {number}", "revision": "r1",
                "geometry_edited": False, "geometry_preserved_verified": True,
                "added_text": False, "objects_only": True,
                "complete_model_verified": True, "color_match_verified": True,
                "all_parts_verified": True,
            })

    def audit(self, rows):
        audit = validator.Audit(self.root / "Submission manifest.json")
        sources = audit.sources(self.sources)
        cover = {
            "id": "web-cover", "path": self.sources[0]["path"],
            "slot": "web_cover", "kind": "original_photo", "source_photo_id": "P0",
            "angle": self.sources[0]["angle"], "revision": "r1",
            "complete_model_verified": True, "color_match_verified": True,
        }
        audit.assets([*copy.deepcopy(rows), cover], sources, {"r1"})
        return audit

    def asset_blockers(self, audit):
        return [issue for issue in audit.issues
                if issue["level"] == "blocker" and issue["field"].startswith("assets[")]

    def test_three_distinct_source_edits_supply_three_views(self):
        audit = self.audit(self.edits)
        self.assertEqual(audit.facts["declared_distinct_real_life_views"], 3)
        self.assertEqual(audit.issues, [])

    def test_expected_derivative_hash_difference_does_not_warn(self):
        audit = self.audit(self.edits)
        self.assertFalse(any(issue["level"] == "warning" for issue in audit.issues))

    def test_alternate_edits_of_one_source_count_once(self):
        rows = copy.deepcopy(self.edits)
        for row in rows:
            row["source_photo_id"] = "P0"
            row["angle"] = self.sources[0]["angle"]
        audit = self.audit(rows)
        self.assertEqual(audit.facts["declared_distinct_real_life_views"], 1)
        self.assertEqual(self.asset_blockers(audit), [])

    def test_missing_or_wrong_qualification_flags_block_and_do_not_count(self):
        expected = {
            "geometry_edited": False, "geometry_preserved_verified": True,
            "added_text": False, "objects_only": True, "color_match_verified": True,
        }
        for flag, value in expected.items():
            for absent in (True, False):
                with self.subTest(flag=flag, absent=absent):
                    row = copy.deepcopy(self.edits[0])
                    if absent:
                        row.pop(flag)
                    else:
                        row[flag] = not value
                    audit = self.audit([row])
                    self.assertGreater(len(self.asset_blockers(audit)), 0)
                    self.assertEqual(audit.facts["declared_distinct_real_life_views"], 0)

    def test_missing_original_source_blocks_studio_evidence(self):
        row = copy.deepcopy(self.edits[0])
        row["source_photo_id"] = "missing"
        audit = self.audit([row])
        self.assertTrue(self.asset_blockers(audit))
        self.assertEqual(audit.facts["declared_distinct_real_life_views"], 0)

    def test_cad_and_artwork_are_not_evidence(self):
        for kind in ("cad_preview", "artwork"):
            with self.subTest(kind=kind):
                rows = copy.deepcopy(self.edits)
                for row in rows:
                    row["kind"] = kind
                audit = self.audit(rows)
                self.assertTrue(self.asset_blockers(audit))
                self.assertEqual(audit.facts["declared_distinct_real_life_views"], 0)

    def test_imagegen_process_flag_does_not_disqualify_qualified_photo_edit(self):
        rows = copy.deepcopy(self.edits)
        for row in rows:
            row["generated"] = True
        audit = self.audit(rows)
        self.assertEqual(audit.facts["declared_distinct_real_life_views"], 3)
        self.assertEqual(audit.issues, [])

    def test_qualified_studio_edit_is_permitted_in_print_profile_slot(self):
        rows = copy.deepcopy(self.edits)
        profile = copy.deepcopy(rows[0])
        profile.update(id="profile-evidence", slot="print_profile", generated=True)
        audit = self.audit([*rows, profile])
        self.assertEqual(audit.issues, [])

    def test_original_photos_remain_backwards_compatible_without_edit_flags(self):
        rows = [{
            "id": f"original-{number}", "path": source["path"],
            "slot": "real_life", "kind": "original_photo",
            "source_photo_id": source["id"], "angle": source["angle"],
            "revision": "r1", "complete_model_verified": True,
            "color_match_verified": True,
        } for number, source in enumerate(self.sources)]
        audit = self.audit(rows)
        self.assertEqual(audit.facts["declared_distinct_real_life_views"], 3)
        self.assertEqual(audit.issues, [])

    def test_an_edited_angle_must_match_its_real_source_angle(self):
        rows = [copy.deepcopy(self.edits[0])]
        rows[0]["angle"] = "invented reverse view"
        audit = self.audit(rows)
        self.assertTrue(any(issue["level"] == "error" and issue["field"] == "assets[0].angle"
                            for issue in audit.issues))
        self.assertEqual(audit.facts["declared_distinct_real_life_views"], 0)


if __name__ == "__main__":
    unittest.main()
