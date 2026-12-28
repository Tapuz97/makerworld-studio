---
name: makerworld-scad
description: Create, repair and test self-contained OpenSCAD customizers for MakerWorld MakerLab Parametric Model Maker. Use for Customize failures, parametric controls, automatic print plate fitment, multi-plate 3MF export and SCAD release preparation.
---

# MakerWorld OpenSCAD apps

Start from the approved model, dimensions, actual print feedback and target printer profile. Inspect existing source, physical revision and intended variants. Preserve the working revision and write the new version alongside it. Resolve routine defaults from the project. Ask only for missing inputs that affect function or fit.

## Build the customizer

1. Deliver one portable `.scad` file. Keep geometry, tolerances and helper modules self-contained. Replace external assets, machine paths, unsupported libraries and font dependencies with portable equivalents. Preserve thread, snap, mating and load-bearing geometry. Check assembly and print orientation separately.
2. Expose only controls a user needs. Group parameters with `/* [Material] */` or `/* [Print] */`. Put a short label and units above each literal default, such as `length_m = 3; // [0.5:0.1:20]`. Use choices for variants and replacement parts. Keep formulas and internal constants below `/* [Hidden] */`. Preserve working parameter names when updating an app.
3. Derive dimensions from the entered values. Apply each allowance once in the right direction. Validate combinations, minimum walls, clearance, supported build heights and single-part fit. Give actionable messages for impossible inputs. Choose defaults that generate a complete printable set.
4. For the spool / reel, use material length, flat width and thickness of a complete wrap. Add 0.3 mm **per wrap** to the entered thickness. Size the winding diameter using `2*sqrt(core_r*core_r + length_m*1000*(wrap_mm+0.3)/PI)`. Apply the approved small reel's rim allowance to every size. Add the separate width allowance to the gap between flanges. Keep the use case general and support printing a replacement core or cap.

## Fit every generated part on the fewest plates

Read the actual printer's usable XY polygon, height, excluded regions and selected print process. Include brim, supports, toolhead clearance for sequential printing and any reserved purge area. Use safe print orientations and the final dimensions including projections. For the spool project use the approved +0.3 mm per wrap on entered thickness once, distinct from the axial width clearance. Recalculate placement when a parameter or printer changes.

- Try one plate first. Test rotations, rows, staggered and diagonal placements using the actual footprints. Center each populated layout as a group and check every part against the bed and its exclusions. Try alternative offsets or the opposite diagonal where needed.
- Add a plate only when the preceding options fail. For many parts, compare candidate packings and start with the largest parts. Check the total quantity of every part. Keep the smallest verified plate count and describe any search limits. Reject a part that cannot fit on its own with a helpful size limit.
- Use contiguous `mw_plate_1()`, `mw_plate_2()` modules. Each emits only the parts assigned to it. Leave unused modules empty and verify that MakerLab omits them. Put optional assembled geometry inside `mw_assembly_view()`. Omit all top-level geometry and calls to plate modules from the distributed source. MakerLab calls those modules itself. [MakerLab multi-plate syntax](https://forum.bambulab.com/t/parametric-model-maker-v0-10-0-multi-plate-3mf-generation/144618)

For two equal circular parts on a square bed, use the following example after checking actual keep-outs. For a rectangular bed, test both axes and the available center-to-center diagonal. The example assumes `diameter` includes all projected geometry, `output` is Both, Core or Cap, and the model defines `core()` and `cap()`.

```scad
usable = bed_size_mm - 2 * edge_mm;
spacing = diameter + gap_mm;
straight = diameter + spacing <= usable;
diagonal = diameter + spacing / sqrt(2) <= usable;
pair = output == "Both" && (straight || diagonal);
offset = straight ? [spacing/2, 0, 0]
                  : [spacing/(2*sqrt(2)), -spacing/(2*sqrt(2)), 0];
assert(diameter <= usable, "Choose a larger bed or reduce the part diameter.");

module mw_plate_1() {
    if (pair) {
        translate(-offset) core();
        translate(offset) cap();
    } else if (output == "Cap") {
        cap();
    } else {
        core();
    }
}
module mw_plate_2() {
    if (output == "Both" && !pair) cap();
}
```

## Test the app

1. Exercise the default, min/max, representative sizes, replacements, invalid combinations and values immediately on both sides of each layout transition. Check dimensions, clearances, mesh integrity and part counts. For a 256 mm square with a 3 mm edge and 4 mm part gap, two 112 mm circles fit side by side, two 124 mm circles fit diagonally, and two 172 mm circles require two plates. Test the 122/124 and 144/146 mm boundaries with even diameters.
2. Export each populated plate separately using desktop OpenSCAD or an available compatible runtime. In a temporary copy append exactly one call such as `mw_plate_1();`. Use `openscad -o plate1.stl --export-format binstl -D length_m=4.1 preview.scad`. Repeat for other plates and overrides. Check empty modules separately. Keep the distributed file free of test calls.
3. From this skill directory use [check_plates.py](scripts/check_plates.py) with Python 3 and the binary STLs in plate order. Example values come from a P1S profile with a front-left keep-out. Substitute the actual profile values. Use `--round` for circular footprints and omit it for conservative rectangular bounds. Repeat `--exclude` for additional rectangles.

```powershell
python scripts/check_plates.py plate1.stl --bed 256 256 250 --edge 3 --gap 4 --exclude 0 0 18 28 --round --centered --expect 2
python scripts/check_plates.py plate1.stl plate2.stl --bed 256 256 250 --edge 3 --gap 4 --exclude 0 0 18 28 --round --centered --expect 1 1
```

The checker reports JSON and exits nonzero on failure. It checks mesh edge counts, connected components, Z, centered bed placement, margins and conservative gaps. Use one expected count per populated plate. Inspect complex or nested shapes directly and assess actual process clearance in the slicer.

4. Open the exact source in [Parametric Model Maker](https://makerworld.com/en/makerlab/parametricModelMaker) through the Creator Portal. Verify that controls load, defaults generate, edits update geometry and the plate selector shows the expected layouts. Generate and download the **3MF** for each layout class. If Customize closes immediately, isolate the source in MakerLab, check parsing, missing dependencies and default assertions, then retest the corrected file. For an authorized published update, verify the listing's Customize link separately.
5. Open the exported 3MF in Bambu Studio with the target printer. Inspect each plate before auto-arranging. Verify part counts, actual positions, orientation, exclusions, clearance and height. Slice every plate and inspect first-layer paths, brims, supports and collisions. Fix placement in the generator and repeat the export if the slicer requires manual correction. Record which checks ran locally, in MakerLab and on actual prints. If an environment is unavailable, state what remains unverified.

## Hand off

Return the source path, parameters, fit limits, tested plate counts and results. For release packaging copy the exact checked file to `<ModelName>_Upload/stl3mf/`. Add its manifest `raw_models` entry with `path` set to `../stl3mf/<name>.scad`, `sha256`, `revision` and `role` describing the customizer. Keep the verified print profile and its physical revision distinct from the generator revision. Give the publishing skill the source for **Raw Model Files** and the known limits for listing copy. SCAD creation alone grants no upload permission.
