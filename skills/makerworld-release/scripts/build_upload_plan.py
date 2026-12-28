"""Build a local upload plan from the manifest and canonical copy, without browser access."""
import argparse
import json
import re
import sys
from pathlib import Path


def description(root, entry):
    path = (root / entry["description_file"]).resolve()
    if path.parent != root:
        raise ValueError("Keep canonical descriptions in text/")
    body = path.read_text(encoding="utf-8-sig")
    match = re.fullmatch(r"Title: ([^\n]+)\n\nDescription:\n(.+)", body, re.DOTALL)
    if not match or match[1] != entry["name"] or not match[2].strip():
        raise ValueError(f"Check the title and description in {path.name}")
    return match[2].strip()


def build(manifest_path):
    root = manifest_path.resolve().parent
    data = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    model = data["model"]
    profile, = data["print_profiles"]
    body = description(root, model)
    fields = {
        "title": model["name"],
        "category": model["category"].split(">")[-1].strip(),
        "tags": model["tags"],
        "description": body,
        "richText": bool(re.search(r"^(?:#{1,3} |[-*] |\d+\. )|\*\*", body, re.M)),
    }
    post = data.get("community", {}).get("inline_text")
    if post:
        if len(post.encode("utf-16-le")) > 1000:
            raise ValueError("Inline community post exceeds 500 UTF-16 units")
        fields["communityPost"] = post
    groups = {}
    for asset in data["assets"]:
        if asset["slot"] != "community":
            groups.setdefault(asset["slot"], []).append(asset["path"])
    result = {
        "model": fields,
        "profile": {"title": profile["name"], "description": description(root, profile), "file": profile["file"]},
        "images": [{"slot": slot, "files": files} for slot, files in groups.items()],
    }
    if data.get("publication"):
        result["publication"] = data["publication"]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--write", action="store_true", help="Create Upload plan.json if absent. Default prints a preview.")
    args = parser.parse_args()
    try:
        output = json.dumps(build(args.manifest), ensure_ascii=False, indent=2) + "\n"
        if args.write:
            target = args.manifest.with_name("Upload plan.json")
            with target.open("x", encoding="utf-8") as file:
                file.write(output)
            print(target)
        else:
            sys.stdout.buffer.write(output.encode("utf-8"))
    except (OSError, KeyError, ValueError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
