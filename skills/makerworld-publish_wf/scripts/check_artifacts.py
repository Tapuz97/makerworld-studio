"""Read-only dependency inventory for a MakerWorld release or partial selection."""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "makerworld-release" / "scripts"))
from validate_submission import Audit, digest


def read_json(path):
    if not path.is_file():
        return {}
    value = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected an object in {path}")
    return value


def image_groups(plan):
    groups = {}
    for entry in plan.get("images", []):
        slot = entry["slot"]
        if slot in groups or not isinstance(entry["files"], list):
            raise ValueError(f"Use one file list per slot: {slot}")
        groups[slot] = entry["files"]
    return groups


def check(text, selection=None, mobile=True, community=True):
    text = text.resolve()
    selected = selection or {}
    manifest = read_json(text / "Submission manifest.json")
    handoff = read_json(text / "Release handoff.json")
    plan = read_json(text / "Upload plan.json") or handoff.get("upload", {})
    hashes = {(text / item["path"]).resolve(): item["sha256"] for item in handoff.get("files", [])}
    audit = Audit(text / "Submission manifest.json")
    report = {key: {"available": [], "missing": [], "review": []} for key in ("studio", "covers", "listing")}
    groups = {}
    source_ids = {}
    for asset in manifest.get("assets", []):
        if asset.get("source_photo_id"):
            source_ids[(asset["slot"], (text / asset["path"]).resolve())] = asset["source_photo_id"]
        groups.setdefault(asset["slot"], []).append(asset["path"])
    groups.update(image_groups(plan))
    overrides = image_groups(selected)
    groups.update(overrides)

    def check_file(path, stage, explicit):
        record = report[stage]
        if not path.is_file() or not path.stat().st_size:
            record["missing"].append(str(path))
            return False
        if not explicit and path in hashes and audit.hash(path) != hashes[path]:
            record["review"].append(f"Changed since handoff: {path}")
            return False
        return True

    required = {"real_life": (3, 16), "print_profile": (1, 37), "web_cover": (1, 1)}
    if mobile or "app_cover" in overrides:
        required["app_cover"] = (1, 1)
    for slot, (minimum, maximum) in required.items():
        stage = "covers" if slot.endswith("cover") else "studio"
        record = report[stage]
        seen = set()
        sources = set()
        distinct = 0
        for name in groups.get(slot, []):
            path = (text / name).resolve()
            if not check_file(path, stage, slot in overrides):
                continue
            start = len(audit.issues)
            audit.image(path, str(path), slot)
            issues = [i["message"] for i in audit.issues[start:] if i["level"] in ("blocker", "error")]
            if issues or path.stat().st_size > 30_000_000:
                record["review"].append(f"{path}: {', '.join(issues) or 'Over 30 MB'}")
                continue
            sha = audit.hash(path)
            if sha in seen:
                record["review"].append(f"Duplicate in {slot}: {path}")
                continue
            seen.add(sha)
            source = source_ids.get((slot, path))
            if slot == "real_life" and source and source in sources:
                record["review"].append(f"Repeated source in real_life: {path}")
                continue
            if source:
                sources.add(source)
            distinct += 1
            record["available"].append({"slot": slot, "path": str(path), "sha256": sha})
        if distinct < minimum:
            record["missing"].append(f"{slot}: need {minimum - distinct} more")
        if len(seen) > maximum:
            record["review"].append(f"{slot}: select at most {maximum}")

    listing = report["listing"]
    for name in ("Submission manifest.json", "Upload plan.json"):
        path = text / name
        if path in hashes and (not path.is_file() or audit.hash(path) != hashes[path]):
            listing["review"].append(f"Reconcile changed package metadata: {path}")
    profiles = manifest.get("print_profiles", [])
    for key, data in (("model", manifest.get("model", {})), ("profile", profiles[0] if profiles else {})):
        override = selected.get(key, {})
        fields = {**data, **plan.get(key, {}), **override}
        title = override.get("title", fields.get("title", fields.get("name")))
        body = fields.get("description")
        if "description_file" in override:
            body = None
        elif body and "description" not in override and fields.get("description_file"):
            path = (text / fields["description_file"]).resolve()
            if path in hashes and (not path.is_file() or audit.hash(path) != hashes[path]):
                listing["review"].append(f"Reconcile canonical copy with plan: {path}")
        if not body and "description" not in override:
            name = fields.get("description_file", f"{key if key == 'model' else 'print_profile'}_titleDescription.txt")
            if name:
                path = (text / name).resolve()
                if check_file(path, "listing", "description_file" in override):
                    copy = path.read_text(encoding="utf-8-sig").strip()
                    header, sep, content = copy.partition("\n\nDescription:\n")
                    if sep and header.startswith("Title: "):
                        file_title = header[7:].strip()
                        if title and title != file_title:
                            listing["review"].append(f"{key}: conflicting titles")
                        title = title or file_title
                        body = content
                    elif "description_file" in override:
                        body = copy
                    else:
                        listing["review"].append(f"{key}: check canonical copy format")
                    listing["available"].append({"slot": key, "path": str(path)})
        for field, value in (("title", title), ("description", body)):
            if isinstance(value, str) and value.strip():
                listing["available"].append(f"{key}.{field}")
            else:
                listing["missing"].append(f"{key}.{field}")
        if key == "model" and not fields.get("category"):
            listing["missing"].append("model.category")
    if community:
        override = selected.get("community", {})
        post = override.get("text") or selected.get("model", {}).get("communityPost")
        if not post:
            name = override.get("post_file", manifest.get("community", {}).get("post_file") or "community_post.txt")
            path = (text / name).resolve()
            if "post_file" not in override and not path.is_file() and path not in hashes:
                post = plan.get("model", {}).get("communityPost") or manifest.get("community", {}).get("inline_text")
            if not post and check_file(path, "listing", "post_file" in override):
                post = path.read_text(encoding="utf-8-sig")
        if post and post.strip():
            listing["available"].append("community")
        else:
            listing["missing"].append("community")
    for stage, result in report.items():
        result["status"] = "missing" if result["missing"] else "review" if result["review"] else "available"
        if result["status"] != "available":
            result["workflow"] = "makerworld-" + stage
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("text", type=Path, help="Package text directory, even if it has yet to be created")
    parser.add_argument("--selection", type=Path, help="Partial upload plan with explicitly selected artifacts")
    parser.add_argument("--web-only", action="store_true")
    parser.add_argument("--no-community", action="store_true")
    args = parser.parse_args()
    try:
        if args.selection and not args.selection.is_file():
            raise ValueError(f"Selection file missing: {args.selection}")
        result = check(args.text, read_json(args.selection) if args.selection else None,
                       mobile=not args.web_only, community=not args.no_community)
    except (OSError, KeyError, ValueError, TypeError, AttributeError) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2))
    return int(any(stage["status"] != "available" for stage in result.values()))


if __name__ == "__main__":
    sys.exit(main())
