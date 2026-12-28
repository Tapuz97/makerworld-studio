# Local verification

Use synthetic examples to exercise the handoff and upload contracts. Run the Node test suite and Python checks described in the repository README. The browser fixtures intercept requests and use a separate headless Chrome context. The MCP smoke test starts a stdio server and checks tool discovery. The Python tests validate local artifacts and the dependency preflight. None of these checks verifies a live listing or physical print.
