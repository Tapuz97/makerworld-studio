---
name: makerworld-setup
description: Check the local MakerWorld plugin and connect its native tools to an existing Chrome session through the official Playwright MCP extension.
---

# MakerWorld setup

Check that `connectionStatus` is available in the current chat. If it is absent after local installation, start a fresh chat or restart the app; do not claim that source files on disk mean the tools are loaded.

Invoke `connectionStatus({workspaceRoot: <active project absolute directory>, connect: true})` and report the observed state. The native adapter requires the official Microsoft Playwright MCP Chrome extension and its pairing flow. It does not reuse Codex's built-in `@Chrome` transport. Use the current official [extension setup instructions](https://github.com/microsoft/playwright-mcp/blob/main/extension/README.md) when setup is needed. Keep connection tokens in local runtime configuration; do not expose them, export cookies or copy a locked Chrome profile.

Connection setup does not authorize uploads. Do not change a MakerWorld draft, upload an image, join a program or publish anything as part of onboarding. Use [makerworld-publish_wf](../makerworld-publish_wf/SKILL.md) for authorized uploads. Follow its browser fallback when the native extension is unavailable.

For a clean checkout or marketplace copy, use Node.js 22+ and run `npm ci --omit=dev --ignore-scripts --engine-strict` in the active plugin root if dependencies are missing. Restart the host. For a standalone Codex install on Windows, install the source package using `powershell -File scripts/install.ps1` from the plugin root. This installs Node dependencies, runs tests, registers the local marketplace and installs the plugin. Use Python 3 with Pillow for validation. The optional agent preset is installed separately through `scripts/install.ps1 -InstallAgent -ProjectRoot <project>`.
