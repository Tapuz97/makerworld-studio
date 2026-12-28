# MakerWorld Studio

A local Codex plugin for preparing 3D-print listings and managing MakerWorld releases. The plugin ID is `makerworld@makerworld-local`. The five workflows are [studio evidence](skills/makerworld-studio/SKILL.md), [desktop and mobile covers](skills/makerworld-covers/SKILL.md), [listing and community copy](skills/makerworld-listing/SKILL.md), [plate-aware OpenSCAD apps](skills/makerworld-scad/SKILL.md) and [publishing](skills/makerworld-publish_wf/SKILL.md). Local preparation, setup and the legacy upload entry are bundled too.

## Install and test

Download the [latest plugin ZIP](https://github.com/Tapuz97/makerworld-studio/releases/latest) and extract it, or clone the repository. Keep the folder in a stable location because the local marketplace points to it.

The Windows installer needs Node.js 20+, npm, Python 3 with Pillow, Chrome and the Codex CLI. From the plugin root run:

```powershell
python -m pip install Pillow
powershell -File scripts/install.ps1
```

The installer runs the Node tests, registers a local marketplace and installs the plugin. A separate copy using the same marketplace name should be updated in place. Use `-InstallAgent -ProjectRoot <project>` for the optional agent. Start a fresh chat to load installed tools. See [setup](skills/makerworld-setup/SKILL.md) for native Playwright MCP pairing. A Codex Chrome connection is an independent fallback.

Run `npm.cmd ci` and `npm.cmd test` for browser fixtures, tool contracts, release retries and a stdio MCP smoke test. Run `python -B -m unittest discover -s skills/makerworld-release/scripts/tests` for the validator. Tests use synthetic assets and isolated browser contexts.

## Use

Example request:

> Use $makerworld:makerworld-publish_wf to prepare a draft for this project. Use my existing covers and three print photos. Fill in the missing listing copy and save a draft.

For local preparation, point the workflow at the approved project, 3MF, physical print photos and any existing text. Record the actual printer settings, model ownership, rights and applicable hardware. Each project keeps its own `<ModelName>_Upload` folder. For production, set `account.handle` in the package’s `text/Design context.json` to the verified MakerWorld handle without `@`. The bundled template has no account or license selection. To reuse preferences across projects, keep a personal copy of the [design context](skills/makerworld-release/references/design-context.json) in the user home directory at `.codex/makerworld/design-context.json`. The [handoff guide](skills/makerworld-release/references/preparation-handoff.md) explains project overrides and local snapshots.


Invoke `$makerworld:makerworld-publish_wf` for an end-to-end request. The workflow runs its [artifact preflight](skills/makerworld-publish_wf/scripts/check_artifacts.py) and reuses verified or selected studio, cover and listing artifacts. It invokes the corresponding skills for gaps. SCAD is optional. Default uploads save a draft. Explicit production requests require a verified package and applicable owner decisions. The [tool reference](skills/makerworld-release/references/callable-operations.md) documents the 13 MCP tools. The native path handles one complete 3MF, Original classification, supported rights, raw STL/SCAD files and image groups. Use the [browser workflow](skills/makerworld-publish_wf/references/browser-workflow.md) for additional platform branches such as catalog hardware, videos, documentation and remixes.

The [local preparation skill](skills/makerworld-release/SKILL.md) explains `build_upload_plan.py` and `validate_submission.py`. The [SCAD skill](skills/makerworld-scad/SKILL.md) documents `check_plates.py` and MakerLab/slicer checks. Image editing uses the host ImageGen tool. Generation and browser fallback require the corresponding host tools. The plugin runs locally and needs an authenticated MakerWorld session for remote actions. Plugin source and dependencies are independent of private project assets, receipts and Chrome credentials.


## Scope and verification

The native connector targets the supported English MakerWorld draft editor. Check the live form first. A changed interface, existing published listing, new creator-center flow or unrecognized field can require the host’s browser workflow. Verify the public model separately from a submission under review. The test suite uses synthetic data and intercepted browser pages. It never publishes a listing.

Keep credentials, local context snapshots, project photos, release packages and receipts outside the repository. Chrome pairing uses the official Playwright MCP extension. The server stores upload checkpoints locally under `.codex/makerworld` in the user's home directory.
