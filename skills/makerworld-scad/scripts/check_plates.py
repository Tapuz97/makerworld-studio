"""Check print-oriented binary STL exports, one per populated SCAD plate."""

import argparse
import json
import math
import struct
import sys
from collections import Counter
from itertools import chain, combinations
from pathlib import Path


def components(path):
    data = path.read_bytes()
    if len(data) < 84:
        raise ValueError(f"{path}: missing binary STL header")
    count = struct.unpack_from("<I", data, 80)[0]
    if not count or len(data) != 84 + count * 50:
        raise ValueError(f"{path}: expected a nonempty binary STL")
    parents = {}
    edges = Counter()

    def root(vertex):
        while parents[vertex] != vertex:
            parents[vertex] = parents[parents[vertex]]
            vertex = parents[vertex]
        return vertex

    for triangle in struct.iter_unpack("<12fH", data[84:]):
        points = [triangle[i:i + 3] for i in (3, 6, 9)]
        if len(set(points)) != 3 or not all(math.isfinite(v) for p in points for v in p):
            raise ValueError(f"{path}: invalid triangle")
        for point in points:
            parents.setdefault(point, point)
        for a, b in zip(points, points[1:] + points[:1]):
            edges[tuple(sorted((a, b)))] += 1
            parents[root(a)] = root(b)
    if any(n != 2 for n in edges.values()):
        raise ValueError(f"{path}: open or nonmanifold mesh edges")
    groups = {}
    for point in parents:
        groups.setdefault(root(point), []).append(point)
    return list(groups.values())


def inspect(path, args):
    parts = components(path)
    w, h, z = args.bed
    # Simulate centering the entire plate, retaining the original coordinates.
    bounds = [(min(axis), max(axis)) for axis in zip(*chain.from_iterable(parts))]
    origin = [(size - lo - hi) / 2 for size, (lo, hi) in zip((w, h), bounds)]
    errors = []
    if args.centered and any(abs(offset - size / 2) > 0.02 for offset, size in zip(origin, (w, h))):
        errors.append("plate bounds are off center in SCAD coordinates")
    footprints = []
    for part in parts:
        x, y, heights = zip(*part)
        if abs(min(heights)) > 0.02 or max(heights) > z + 0.02:
            errors.append("part does not sit at Z=0 or exceeds build height")
        left, right = min(x) + origin[0], max(x) + origin[0]
        front, back = min(y) + origin[1], max(y) + origin[1]
        if min(left, front, w - right, h - back) < args.edge - 0.02:
            errors.append("insufficient edge margin")
        cx, cy = (left + right) / 2, (front + back) / 2
        radius = max(math.hypot(px + origin[0] - cx, py + origin[1] - cy) for px, py, _ in part)
        footprints.append((left, front, right, back, cx, cy, radius))
        for x0, y0, x1, y1 in args.exclude:
            dx = max(x0 - cx, cx - x1, 0)
            dy = max(y0 - cy, cy - y1, 0)
            if args.round:
                distance = math.hypot(dx, dy) - radius
            else:
                distance = math.hypot(max(x0 - right, left - x1, 0), max(y0 - back, front - y1, 0))
            if distance < args.edge - 0.02:
                errors.append("insufficient clearance from excluded rectangle")
    gaps = []
    for a, b in combinations(footprints, 2):
        if args.round:
            gap = math.hypot(a[4] - b[4], a[5] - b[5]) - a[6] - b[6]
        else:
            gap = math.hypot(max(a[0] - b[2], b[0] - a[2], 0), max(a[1] - b[3], b[1] - a[3], 0))
        gaps.append(round(gap, 3))
        if gap < args.gap - 0.02:
            errors.append("insufficient part clearance")
    return {"file": str(path), "parts": len(parts), "scad_bounds_mm": bounds,
            "bed_xy_boxes_mm": [box[:4] for box in footprints], "gaps_mm": gaps, "errors": errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plates", nargs="+", type=Path)
    parser.add_argument("--bed", nargs=3, type=float, required=True, metavar=("W", "D", "H"))
    parser.add_argument("--edge", type=float, required=True)
    parser.add_argument("--gap", type=float, required=True)
    parser.add_argument("--exclude", nargs=4, type=float, action="append", default=[],
                        metavar=("X0", "Y0", "X1", "Y1"))
    parser.add_argument("--round", action="store_true", help="Use enclosing circles instead of boxes")
    parser.add_argument("--centered", action="store_true", help="Require the SCAD layout centered on XY zero")
    parser.add_argument("--expect", nargs="+", type=int, required=True,
                        help="Expected connected components per populated plate, in order")
    args = parser.parse_args()
    if min(args.bed) <= 0 or min(args.gap, args.edge) <= 0 or min(args.expect) <= 0:
        parser.error("bed dimensions, margins, gaps and expected counts must be positive")
    if any(x0 >= x1 or y0 >= y1 for x0, y0, x1, y1 in args.exclude):
        parser.error("exclusions require increasing XY corners")
    try:
        results = [inspect(path, args) for path in args.plates]
    except (OSError, ValueError) as error:
        parser.error(str(error))
    counts = [result["parts"] for result in results]
    passed = counts == args.expect and not any(result["errors"] for result in results)
    print(json.dumps({"passed": passed, "expected": args.expect, "actual": counts, "plates": results}, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
