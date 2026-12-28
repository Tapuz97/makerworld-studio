"""Offline checks for a MakerWorld submission manifest. Reads files without changing them."""

import argparse
import hashlib
import json
from pathlib import Path
import posixpath
import re
import sys
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

try:
    from PIL import Image, ImageOps
except ImportError:
    Image = ImageOps = None


SLOTS = {"web_cover", "app_cover", "real_life", "model_picture", "print_profile", "community"}
KINDS = {"original_photo", "studio_edit", "cad_preview", "artwork"}
PENDING = {"", "unknown", "pending", "unresolved", "undecided", "tbd"}


def normalized(value):
    return " ".join(value.casefold().split()) if isinstance(value, str) else ""


def form_length(value):
    return len(value.encode("utf-16-le", errors="surrogatepass")) // 2


def plate_revisions(profile):
    plates = profile.get("plates", [])
    if not isinstance(plates, list):
        return set()
    return {p["revision_id"] for p in plates if isinstance(p, dict) and isinstance(p.get("revision_id"), str) and p["revision_id"]}


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def palette(value):
    if not isinstance(value, list) or not value:
        raise ValueError("Expected an ordered array of filament hex colors.")
    colors = []
    for entry in value:
        if not isinstance(entry, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?", entry):
            raise ValueError("Expected #RRGGBB or #RRGGBBAA for each filament.")
        code = entry.upper()
        colors.append(code[:7] if len(code) == 9 and code.endswith("FF") else code)
    return colors


def inspect_3mf(path):
    with ZipFile(path) as archive:
        corrupt = archive.testzip()
        if corrupt:
            raise ValueError(f"CRC failure in {corrupt}")
        model_path = "3D/3dmodel.model"
        if "_rels/.rels" in archive.namelist():
            rels = ET.fromstring(archive.read("_rels/.rels"))
            for rel in rels:
                if rel.get("Type", "").rstrip("/").endswith("/3dmodel") and rel.get("TargetMode") != "External":
                    model_path = posixpath.normpath(unquote(rel.get("Target", "")).lstrip("/"))
                    break
        model = ET.fromstring(archive.read(model_path))
        if model.tag.rsplit("}", 1)[-1] != "model":
            raise ValueError("3MF start part does not contain a model")
        objects = model.findall("./{*}resources/{*}object")
        items = model.findall("./{*}build/{*}item")
        object_ids = {obj.get("id") for obj in objects}
        if not objects or not items:
            raise ValueError("3MF start part has no objects or build items")
        for item in items:
            external = any(k.endswith("}path") for k in item.attrib)
            if not external and item.get("objectid") not in object_ids:
                raise ValueError("3MF build item refers to a missing local object")
        facts = {"root_objects": len(objects), "build_items": len(items)}
        if "Metadata/model_settings.config" in archive.namelist():
            settings = ET.fromstring(archive.read("Metadata/model_settings.config"))
            plates = []
            for plate in settings.findall("./{*}plate"):
                metadata = {m.get("key"): m.get("value") for m in plate.findall("./{*}metadata")}
                plates.append({"id": metadata.get("plater_id"), "name": metadata.get("plater_name"),
                               "objects": len(plate.findall("./{*}model_instance"))})
            if plates:
                # Match declared order against plate numbers, even if XML order differs.
                if all(str(p["id"]).isdigit() for p in plates):
                    plates.sort(key=lambda p: int(p["id"]))
                facts["plates"] = plates
        if "Metadata/project_settings.config" in archive.namelist():
            settings = json.loads(archive.read("Metadata/project_settings.config"))
            if not isinstance(settings, dict):
                raise ValueError("Invalid Bambu project settings JSON.")
            if settings.get("filament_colour"):
                facts["filament_color_hex"] = palette(settings["filament_colour"])
        return facts


class Audit:
    def __init__(self, manifest):
        self.base = manifest.parent
        self.issues = []
        self.facts = {"images": {}, "profiles": {}}
        self.hashes = {}

    def issue(self, level, field, message):
        self.issues.append({"level": level, "field": field, "message": message})

    def record(self, value, loc):
        if not isinstance(value, dict):
            self.issue("error", loc, "Expected a JSON object.")
            return {}
        return value

    def array(self, value, loc):
        if value is None:
            self.issue("blocker", loc, "Supply a list, including an empty list where appropriate.")
            return []
        if not isinstance(value, list):
            self.issue("error", loc, "Expected a JSON array.")
            return []
        return value

    def string(self, value, loc, limit=None, required=True):
        if value is None or (isinstance(value, str) and not value.strip()):
            if required:
                self.issue("blocker", loc, "Value pending.")
            return ""
        if not isinstance(value, str):
            self.issue("error", loc, "Expected text.")
            return ""
        if limit and form_length(value) > limit:
            self.issue("error", loc, f"Exceeds {limit} characters ({form_length(value)} UTF-16 units).")
        return value

    def file(self, value, loc, suffix=None):
        value = self.string(value, loc)
        if not value:
            return None
        path = Path(value)
        if not path.is_absolute():
            path = self.base / path
        if suffix and path.suffix.lower() != suffix:
            self.issue("error", loc, f"Expected a {suffix} file.")
        if not path.is_file() or path.stat().st_size == 0:
            self.issue("error", loc, "File is absent or empty.")
            return None
        return path

    def hash(self, path):
        if path not in self.hashes:
            self.hashes[path] = digest(path)
        return self.hashes[path]

    def image(self, path, loc, slot):
        size = path.stat().st_size
        facts = {"bytes": size}
        self.facts["images"][loc] = facts
        cover = slot in {"web_cover", "app_cover"}
        limited = cover or slot == "model_picture"
        if limited and size > 30 * 1024 * 1024:
            self.issue("error", loc, "Exceeds the 30 MB upload limit even in binary units.")
        elif limited and size > 30_000_000:
            self.issue("warning", loc, "Near the 30 MB boundary. Confirm decimal/binary handling in the uploader.")
        if Image is None:
            self.issue("blocker", loc, "Install Pillow to verify this image's decoded format and dimensions.")
            return
        try:
            with Image.open(path) as im:
                im.verify()
            with Image.open(path) as im:
                fmt = im.format
                view = ImageOps.exif_transpose(im)
                view.load()
                w, h = view.size
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
            self.issue("error", loc, f"Image cannot be decoded: {exc}")
            return
        facts.update(format=fmt, width=w, height=h)
        allowed = {"JPEG", "PNG", "GIF"} if cover else {"JPEG", "PNG", "GIF", "WEBP"}
        if limited and fmt not in allowed:
            self.issue("error", loc, f"Decoded format {fmt} is unsupported for this slot.")
        if slot == "web_cover" and w * 3 != h * 4:
            self.issue("error", loc, "Desktop cover must be 4:3.")
        if slot == "app_cover" and w * 4 != h * 3:
            self.issue("error", loc, "Separate portrait app-cover slot requires 3:4.")

    def model(self, value):
        m = self.record(value, "model")
        self.string(m.get("name"), "model.name", 50)
        for key in ("category", "classification", "license", "visibility"):
            value = self.string(m.get(key), "model." + key)
            if value and normalized(value) in PENDING:
                self.issue("blocker", "model." + key, "Resolve this selection.")
        self.file(m.get("description_file"), "model.description_file")
        tags = self.array(m.get("tags"), "model.tags")
        if len(tags) > 50:
            self.issue("error", "model.tags", "Maximum 50 tags.")
        for i, tag in enumerate(tags):
            self.string(tag, f"model.tags[{i}]", 100)
        urls = self.array(m.get("source_urls"), "model.source_urls")
        for i, url in enumerate(urls):
            parsed = urlsplit(url) if isinstance(url, str) else None
            if parsed is None or parsed.scheme not in {"https", "http"} or not parsed.netloc:
                self.issue("error", f"model.source_urls[{i}]", "Expected a complete HTTP(S) source URL.")
        if "remix" in normalized(m.get("classification")) and not urls:
            self.issue("blocker", "model.source_urls", "Supply upstream attribution for a remix.")
        for key in ("exclusive_program", "handy_only", "laser_cut", "cyberbrick"):
            value = m.get(key)
            if value is None:
                self.issue("blocker", "model." + key, "Record the selected option.")
            elif not isinstance(value, bool):
                self.issue("error", "model." + key, "Expected true, false or null.")

    def sources(self, entries):
        result = {}
        for i, row in enumerate(self.array(entries, "source_photos")):
            loc = f"source_photos[{i}]"
            row = self.record(row, loc)
            sid = self.string(row.get("id"), loc + ".id")
            path = self.file(row.get("path"), loc + ".path")
            angle = normalized(self.string(row.get("angle"), loc + ".angle"))
            expected = self.string(row.get("sha256"), loc + ".sha256").lower()
            actual = self.hash(path) if path else None
            if path:
                self.image(path, loc, "source")
            if expected and (not re.fullmatch("[0-9a-f]{64}", expected) or actual and expected != actual):
                self.issue("error", loc + ".sha256", "Digest is malformed or differs from the original file.")
            if sid in result:
                self.issue("error", loc + ".id", "Duplicate source ID.")
            if sid:
                result[sid] = {"hash": actual, "angle": angle}
        return result

    def assets(self, entries, sources, revisions):
        assets, slots, angles_by_source, images_seen = {}, {}, {}, {}
        for i, raw in enumerate(self.array(entries, "assets")):
            loc = f"assets[{i}]"
            row = self.record(raw, loc)
            aid = self.string(row.get("id"), loc + ".id")
            kind = self.string(row.get("kind"), loc + ".kind")
            slot = self.string(row.get("slot"), loc + ".slot")
            if kind and kind not in KINDS:
                self.issue("error", loc + ".kind", f"Unknown kind {kind}.")
            if slot and slot not in SLOTS:
                self.issue("error", loc + ".slot", f"Unknown slot {slot}.")
            if aid in assets:
                self.issue("error", loc + ".id", "Duplicate asset ID.")
            if aid:
                assets[aid] = row
            slots.setdefault(slot, []).append(row)
            path = self.file(row.get("path"), loc + ".path")
            if path:
                self.image(path, loc, slot)
            rid = self.string(row.get("revision"), loc + ".revision")
            if rid and rid not in revisions:
                self.issue("blocker", loc + ".revision", "Does not match any listed model/profile revision.")
            evidence = slot in {"real_life", "print_profile"}
            cover = slot in {"web_cover", "app_cover"}
            eligible_evidence = kind == "original_photo"
            if evidence and kind == "studio_edit":
                required = {"geometry_edited": False, "geometry_preserved_verified": True,
                            "added_text": False, "objects_only": True}
                eligible_evidence = (all(row.get(flag) is value for flag, value in required.items())
                                     and row.get("color_match_verified") is True)
                for flag, value in required.items():
                    if row.get(flag) is not value:
                        self.issue("blocker", loc + "." + flag,
                                   "Confirm a text-free, objects-only edit preserving the actual photographed print.")
            elif evidence and kind != "original_photo":
                self.issue("blocker", loc + ".kind", "Use an original print photo or a source-linked, geometry-preserving studio edit.")
            if evidence and row.get("added_text") is True:
                self.issue("blocker", loc + ".added_text", "Evidence images must have no added text or graphics.")
                eligible_evidence = False
            if cover and kind not in {"original_photo", "studio_edit", "artwork"}:
                self.issue("blocker", loc + ".kind", "Cover needs a verified finished-print source.")
            source_id = row.get("source_photo_id")
            if not isinstance(source_id, (str, type(None))):
                self.issue("error", loc + ".source_photo_id", "Expected a source ID or null.")
                source_id = None
            source = sources.get(source_id)
            if (source_id or evidence or cover or kind in {"original_photo", "studio_edit"}) and not source:
                self.issue("blocker", loc + ".source_photo_id", "Link the relevant original photograph.")
            if cover or evidence:
                for flag in (("complete_model_verified", "color_match_verified") if cover else ("color_match_verified",)):
                    if row.get(flag) is not True:
                        self.issue("blocker", loc + "." + flag, "Visual confirmation is outstanding.")
            if evidence and eligible_evidence and source and path:
                angle = normalized(self.string(row.get("angle"), loc + ".angle"))
                if angle != source["angle"]:
                    self.issue("error", loc + ".angle", "Evidence-photo angle differs from its original source.")
                asset_hash = self.hash(path)
                if kind == "original_photo" and source["hash"] and asset_hash != source["hash"]:
                    self.issue("warning", loc + ".path", "File differs from its original. Compare the pair and confirm permitted adjustments.")
                if source["hash"] and slot == "real_life" and angle == source["angle"] and angle and row.get("complete_model_verified") is True and rid in revisions:
                    if images_seen.setdefault(asset_hash, source["hash"]) != source["hash"]:
                        self.issue("error", loc + ".path", "Identical submitted file points to two different original photographs.")
                    seen = angles_by_source.setdefault(source["hash"], angle)
                    if seen != angle:
                        self.issue("error", loc + ".angle", "One original photograph has conflicting view labels.")
        for slot, maximum in (("web_cover", 1), ("app_cover", 1), ("real_life", 16), ("model_picture", 16)):
            if len(slots.get(slot, [])) > maximum:
                self.issue("error", "assets." + slot, f"Maximum {maximum} in this slot.")
        if not slots.get("web_cover"):
            self.issue("blocker", "assets.web_cover", "Desktop cover pending.")
        count = len(set(angles_by_source.values()))
        self.facts["declared_distinct_real_life_views"] = count
        if count < 3:
            self.issue("blocker", "assets.real_life", f"{count} distinct original, declared whole-model views; need 3.")
        return assets

    def profile_file(self, row, loc):
        expected_hash = self.string(row.get("file_sha256"), loc + ".file_sha256").lower()
        if expected_hash and not re.fullmatch(r"[0-9a-f]{64}", expected_hash):
            self.issue("error", loc + ".file_sha256", "Expected the SHA-256 digest of the checked 3MF.")
        if row.get("file_revision_verified") is not True:
            self.issue("blocker", loc + ".file_revision_verified", "Confirm that this exact 3MF contains the approved geometry.")
        if row.get("colors_verified") is not True:
            self.issue("blocker", loc + ".colors_verified", "Compare per-object filament assignments with the finished-print photos.")
        declared_plates = row.get("plates")
        counts = []
        if declared_plates is not None:
            for i, plate in enumerate(self.array(declared_plates, loc + ".plates")):
                field = f"{loc}.plates[{i}]"
                count = self.record(plate, field).get("objects")
                if count is None:
                    self.issue("blocker", field + ".objects", "Record the intended number of object instances.")
                elif type(count) is not int or count < 0:
                    self.issue("error", field + ".objects", "Expected a nonnegative integer.")
                counts.append(count)
        expected_colors = None
        if row.get("filament_color_hex") is not None:
            try:
                expected_colors = palette(row["filament_color_hex"])
            except ValueError as exc:
                self.issue("error", loc + ".filament_color_hex", str(exc))
        path = self.file(row.get("file"), loc + ".file", ".3mf")
        if not path:
            return
        actual_hash = self.hash(path)
        if expected_hash and actual_hash != expected_hash:
            self.issue("blocker", loc + ".file_sha256", "The current file differs from the verified 3MF.")
        try:
            facts = inspect_3mf(path)
        except (OSError, ValueError, BadZipFile, KeyError, EOFError, RuntimeError, ET.ParseError) as exc:
            self.issue("error", loc + ".file", f"Invalid or unreadable 3MF: {exc}")
            return
        facts["sha256"] = actual_hash
        self.facts["profiles"][loc] = facts
        actual_plates = facts.get("plates", [])
        if actual_plates and isinstance(declared_plates, list):
            actual_counts = [p["objects"] for p in actual_plates]
            if len(actual_counts) != len(counts) or any(n is not None and n != a for n, a in zip(counts, actual_counts)):
                self.issue("blocker", loc + ".plates", f"Declared plate object counts {counts}; Bambu archive contains {actual_counts}.")
        elif row.get("plate_layout_verified") is not True:
            self.issue("blocker", loc + ".plate_layout_verified", "Confirm plate layout manually where expected or embedded plate counts are unavailable.")
        if expected_colors:
            actual_colors = facts.get("filament_color_hex")
            if actual_colors is None:
                self.issue("warning", loc + ".filament_color_hex", "No encoded project palette is available; rely on the recorded color review.")
            elif actual_colors != expected_colors:
                self.issue("blocker", loc + ".filament_color_hex", f"Declared palette {expected_colors}; archive contains {actual_colors}.")

    def profiles(self, entries, assets, base_revision):
        profiles = self.array(entries, "print_profiles")
        if not profiles:
            self.issue("blocker", "print_profiles", "A profile is pending for this print-profile workflow.")
        for i, raw in enumerate(profiles):
            loc = f"print_profiles[{i}]"
            row = self.record(raw, loc)
            profile_revision = self.string(row.get("revision_id", base_revision), loc + ".revision_id")
            variants = plate_revisions(row)
            if "file_revision_id" in row and row["file_revision_id"] != profile_revision:
                self.issue("blocker", loc + ".file_revision_id", "The attached 3MF has a different or unverified revision.")
            self.string(row.get("name"), loc + ".name", 60)
            for key in ("printer", "material"):
                self.string(row.get(key), loc + "." + key)
            for key in ("nozzle_mm", "layer_height_mm"):
                n = row.get(key)
                if n is None:
                    self.issue("blocker", loc + "." + key, "Profile setting pending.")
                elif type(n) not in (int, float) or not (0 < n < float("inf")):
                    self.issue("error", loc + "." + key, "Expected a positive finite number in mm.")
            colors = self.array(row.get("filament_colors"), loc + ".filament_colors")
            if not colors:
                self.issue("blocker", loc + ".filament_colors", "Record printed filament colors for photo comparison.")
            for j, color in enumerate(colors):
                self.string(color, f"{loc}.filament_colors[{j}]")
            if row.get("description_file") is not None:
                self.file(row["description_file"], loc + ".description_file")
            self.profile_file(row, loc)
            parts = self.array(row.get("parts"), loc + ".parts")
            if not parts:
                self.issue("blocker", loc + ".parts", "Printed-part inventory pending.")
            for j, raw_part in enumerate(parts):
                ploc = f"{loc}.parts[{j}]"
                part = self.record(raw_part, ploc)
                self.string(part.get("name"), ploc + ".name")
                n = part.get("quantity")
                if type(n) is not int or n <= 0:
                    self.issue("error", ploc + ".quantity", "Expected a positive integer.")
                if part.get("stl") is not None:
                    self.file(part["stl"], ploc + ".stl", ".stl")
            ids = self.array(row.get("photo_asset_ids"), loc + ".photo_asset_ids")
            if not ids:
                self.issue("blocker", loc + ".photo_asset_ids", "At least one matching print-profile photo is pending.")
            elif len(ids) > 37:
                self.issue("error", loc + ".photo_asset_ids", "Maximum 37 photos per profile.")
            evidence = []
            seen = set()
            for j, aid in enumerate(ids):
                aloc = f"{loc}.photo_asset_ids[{j}]"
                if not isinstance(aid, str) or aid not in assets or assets[aid].get("slot") != "print_profile":
                    self.issue("error", aloc, "Unknown print_profile asset ID.")
                elif aid in seen:
                    self.issue("error", aloc, "Duplicate photo asset in the same profile.")
                else:
                    seen.add(aid)
                    evidence.append(assets[aid])
                    if assets[aid].get("revision") not in variants | {profile_revision}:
                        self.issue("blocker", aloc, "Photo revision differs from this profile's revision.")
            if evidence and not any(a.get("all_parts_verified") is True for a in evidence):
                self.issue("blocker", loc + ".photo_asset_ids", "Confirm coverage of every profile component across this photo set.")
            if evidence and not any(a.get("complete_model_verified") is True for a in evidence):
                self.issue("blocker", loc + ".photo_asset_ids", "Confirm at least one complete current print in this profile's photos.")

    def run(self, data):
        data = self.record(data, "manifest")
        if type(data.get("schema_version")) is not int or data.get("schema_version") != 1:
            self.issue("error", "schema_version", "Expected schema version 1.")
        rev = self.record(data.get("revision"), "revision")
        rid = self.string(rev.get("id"), "revision.id")
        status = normalized(self.string(rev.get("physical_test_status"), "revision.physical_test_status"))
        if status in PENDING or status.startswith(("unverified", "untested", "not tested", "not printed", "not_tested", "not_printed", "pending", "cad only", "cad_only")):
            self.issue("blocker", "revision.physical_test_status", "Record finished-print evidence for the exact revision.")
        self.model(data.get("model"))
        sources = self.sources(data.get("source_photos"))
        profiles = data.get("print_profiles")
        revisions = {rid} if rid else set()
        if isinstance(profiles, list):
            revisions.update(p["revision_id"] for p in profiles if isinstance(p, dict) and isinstance(p.get("revision_id"), str) and p["revision_id"])
            for profile in profiles:
                if isinstance(profile, dict):
                    revisions.update(plate_revisions(profile))
        assets = self.assets(data.get("assets"), sources, revisions)
        self.profiles(profiles, assets, rid)
        community = self.record(data.get("community"), "community")
        self.string(community.get("inline_text"), "community.inline_text", 500, required=False)
        if community.get("post_file") is not None:
            self.file(community["post_file"], "community.post_file")
        for i, raw in enumerate(self.array(data.get("decisions"), "decisions")):
            loc = f"decisions[{i}]"
            row = self.record(raw, loc)
            self.string(row.get("field"), loc + ".field")
            state = normalized(row.get("status"))
            if state in PENDING:
                self.issue("blocker", loc, str(row.get("detail") or "Owner decision pending."))
            elif state not in {"confirmed", "resolved", "not_applicable", "not applicable", "not-applicable"}:
                self.issue("error", loc + ".status", "Use confirmed, not_applicable, or pending.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Path to Submission manifest.json")
    parser.add_argument("--ready", action="store_true", help="Also fail if required input or verification is pending")
    parser.add_argument("--json", action="store_true", help="Write one machine-readable report to stdout")
    args = parser.parse_args()
    path = args.manifest.resolve()
    audit = Audit(path)
    try:
        audit.run(json.loads(path.read_text(encoding="utf-8-sig")))
    except (OSError, ValueError, RecursionError) as exc:
        audit.issue("error", "manifest", f"Could not complete validation: {exc}")
    errors = sum(i["level"] == "error" for i in audit.issues)
    blockers = sum(i["level"] == "blocker" for i in audit.issues)
    status = "invalid" if errors else "incomplete" if blockers else "offline_checks_passed"
    report = {"status": status, "errors": errors, "blockers": blockers, "issues": audit.issues, "facts": audit.facts}
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(f"{status}: {errors} error(s), {blockers} pending item(s).")
        for item in audit.issues:
            print(f"[{item['level']}] {item['field']}: {item['message']}")
        print("Offline checks cover recorded inputs. Visual review and current uploader checks remain separate.")
    return 2 if errors else 1 if args.ready and blockers else 0


if __name__ == "__main__":
    raise SystemExit(main())
