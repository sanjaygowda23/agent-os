from __future__ import annotations

import os
import sys
from pathlib import Path

# Always the local storage backend, set before config is imported. Settings
# read the repo's .env, which may select S3, and an environment variable wins
# over the file. Without this, a developer with STORAGE_BACKEND=s3 ran every
# file-tool test against their real bucket: the tests wrote into it, and read
# each other's files back, since every test shares the one bucket where each
# expected its own temp directory. The S3 backend has its own tests, against
# a stub client (test_tools_storage.py).
os.environ["STORAGE_BACKEND"] = "local"

# The service is run as a flat module tree (uvicorn main:app), so tests need
# the service root on sys.path.
SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Importing config also puts `mcp/` on the path, so our MCP modules
# (mcp_client, mcp_tool, mcp_manager) resolve without shadowing the MCP SDK's
# own top-level `mcp` package. See the comment in config.py.
import config  # noqa: E402,F401  (imported for its path bootstrap)
