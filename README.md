# MakerWorld Studio

A local plugin for preparing 3D-print listings and managing MakerWorld releases. The plugin ID is `makerworld`. The standalone Codex installer registers it as `makerworld@makerworld-local`. The five workflows are [studio evidence](skills/makerworld-studio/SKILL.md), [desktop and mobile covers](skills/makerworld-covers/SKILL.md), [listing and community copy](skills/makerworld-listing/SKILL.md), [plate-aware OpenSCAD apps](skills/makerworld-scad/SKILL.md) and [publishing](skills/makerworld-publish_wf/SKILL.md). Local preparation, setup and the legacy upload entry are bundled too.

## Install and test

Clone the repository or extract the [main branch ZIP](https://github.com/Tapuz97/makerworld-studio/archive/refs/heads/main.zip) for the current source. [Tagged releases](https://github.com/Tapuz97/makerworld-studio/releases) may be older. Keep the folder in a stable location because the local marketplace points to it.

### From a clean Git checkout or marketplace

Use Node.js 22+ with npm, Python 3 with Pillow, and Chrome. Versions of image-size from 2.2.0 require Node 22. Install the locked dependencies in the **actual plugin directory** containing package.json and src/server.mjs. A bare Git checkout does not contain node_modules.

```sh
npm ci --omit=dev --ignore-scripts --engine-strict
python -m pip install -r scripts/requirements-ci.txt
```

Choose one client integration. Codex and compatible desktop hosts can load the portable package with local execution. Claude Code and Copilot CLI accept `--plugin-dir` followed by the checkout path. For Cursor, load the local plugin directory. For Gemini CLI, use `gemini extensions link .` from this checkout. Each client starts the same local Node server. Keep credentials and private assets elsewhere.

If a marketplace copies the source without dependencies, repeat the npm step in that installed copy and restart the client. Repeat after a cache replacement. For a managed read-only cache, use a writable local checkout and the corresponding integration. The native Playwright extension still needs pairing and a signed-in Chrome session for remote operations.

### Standalone Codex installer on Windows

The Windows installer needs Node.js 22+, npm, Python 3 with Pillow, Chrome and the Codex CLI. From the plugin root run:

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


## Maintenance

**Refresh MakerWorld dependencies** runs at 05:32 UTC daily or on manual dispatch from main. The updater checks exact direct npm releases against expected repositories, licenses and registry integrity. It follows compatible stable release lines, including patches in the Playwright MCP 0.0 series, and matches the browser fixture package to the exact Playwright build required by that server. It checks Pillow within its current major version. Review other release lines manually.

A runtime change increments the plugin patch version across every manifest and the MCP server. Updates reach main only after the Windows tests, portable schema checks and a separate production-only install of an extracted package pass. No release tag or user installation is created. To verify locally run `python -B scripts/check_plugin.py --smoke` in the Git checkout after the regular tests. This test uses a temporary directory and synthetic inputs.
