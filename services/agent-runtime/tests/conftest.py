from __future__ import annotations

import sys
from pathlib import Path

# The service is run as a flat module tree (uvicorn main:app), so tests need
# the service root on sys.path.
SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Importing config also puts `mcp/` on the path, so our MCP modules
# (mcp_client, mcp_tool, mcp_manager) resolve without shadowing the MCP SDK's
# own top-level `mcp` package. See the comment in config.py.
import config  # noqa: E402,F401  (imported for its path bootstrap)
