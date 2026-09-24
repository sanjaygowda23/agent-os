"""Browser tools (roadmap Section 3 Phase 5, Section 7).

The policy tests matter most: a browser can reach anything the runtime can
reach, so "controlled permissions" has to mean something specific. The
end-to-end tests drive a real Chromium against a local server, and are skipped
when the browser binary is not installed.
"""

from __future__ import annotations

import asyncio
import threading
from functools import partial
from http.server import HTTPServer, SimpleHTTPRequestHandler

import pytest

from config import get_settings
from tools.base import ToolContext, ToolError
from tools.browser import (
    BrowserClickTool,
    BrowserExtractTool,
    BrowserOpenTool,
    BrowserScreenshotTool,
    BrowserTypeTool,
    assert_domain_allowed,
    assert_navigation_allowed,
    build_browser_tools,
    sessions,
)
from tools.registry import build_default_registry


def context(run_id: str = "run-browser") -> ToolContext:
    return ToolContext(run_id=run_id, workspace_id="ws-1", agent_id="a", iteration=1)


# ===========================================================================
# Section 7: where it may go
# ===========================================================================


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://localhost:3000/",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/internal",
        "http://192.168.1.10/",
    ],
)
def test_private_addresses_are_refused(url, monkeypatch):
    """A browser must not be a way around the url_fetch SSRF policy."""
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allow_private", False, raising=False)
    monkeypatch.setattr(settings, "url_fetch_allow_private", False, raising=False)

    with pytest.raises(ToolError):
        assert_navigation_allowed(url, settings)


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.com/"])
def test_non_http_schemes_are_refused(url, monkeypatch):
    """file:// would hand the agent the runtime's own filesystem."""
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allow_private", True, raising=False)

    with pytest.raises(ToolError):
        assert_navigation_allowed(url, settings)


def test_allow_list_permits_the_domain_and_its_subdomains(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allowed_domains", "example.com", raising=False)
    monkeypatch.setattr(settings, "browser_blocked_domains", "", raising=False)

    assert_domain_allowed("https://example.com/page", settings)
    assert_domain_allowed("https://docs.example.com/page", settings)

    with pytest.raises(ToolError, match="not permitted"):
        assert_domain_allowed("https://elsewhere.test/", settings)


def test_a_lookalike_domain_does_not_match(monkeypatch):
    """`notexample.com` must not satisfy an allow-list entry of `example.com`."""
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allowed_domains", "example.com", raising=False)
    monkeypatch.setattr(settings, "browser_blocked_domains", "", raising=False)

    with pytest.raises(ToolError):
        assert_domain_allowed("https://notexample.com/", settings)


def test_block_list_beats_the_allow_list(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allowed_domains", "example.com", raising=False)
    monkeypatch.setattr(settings, "browser_blocked_domains", "secret.example.com", raising=False)

    assert_domain_allowed("https://example.com/", settings)

    with pytest.raises(ToolError, match="blocked"):
        assert_domain_allowed("https://secret.example.com/", settings)


def test_an_empty_allow_list_permits_any_public_site(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allowed_domains", "", raising=False)
    monkeypatch.setattr(settings, "browser_blocked_domains", "", raising=False)

    assert_domain_allowed("https://anything.test/", settings)


# ===========================================================================
# Section 7: what it may do
# ===========================================================================


def test_acting_on_a_page_is_a_write_and_reading_is_not():
    modes = {
        tool.name: tool.default_permissions.mode for tool in build_browser_tools()
    }

    assert modes["browser_open"] == "read"
    assert modes["browser_extract"] == "read"
    assert modes["browser_screenshot"] == "read"
    # Clicking and typing act on someone else's system.
    assert modes["browser_click"] == "write"
    assert modes["browser_type"] == "write"


def test_the_phase_5_tools_are_all_registered():
    names = set(build_default_registry().names())

    assert {
        "browser_open",
        "browser_click",
        "browser_type",
        "browser_extract",
        "browser_screenshot",
    } <= names


async def test_browser_tools_can_be_disabled(monkeypatch):
    monkeypatch.setattr(get_settings(), "browser_enabled", False, raising=False)

    with pytest.raises(ToolError, match="disabled"):
        await BrowserOpenTool().execute({"url": "https://example.com"}, context())


async def test_open_requires_a_url():
    with pytest.raises(ToolError, match="required"):
        await BrowserOpenTool().execute({"url": "  "}, context())


async def test_click_requires_a_selector():
    with pytest.raises(ToolError, match="required"):
        await BrowserClickTool().execute({"selector": ""}, context())


# ===========================================================================
# End to end, against a real Chromium
# ===========================================================================

PAGE = b"""<!doctype html>
<html><head><title>Test Page</title></head>
<body>
  <h1 id="heading">Hello from agent-os</h1>
  <p class="item">First item</p>
  <p class="item">Second item</p>
  <a id="go" href="/second.html">Go to second</a>
  <input id="field" type="text" />
  <script>document.title = document.title;</script>
</body></html>
"""

SECOND = b"""<!doctype html>
<html><head><title>Second Page</title></head>
<body><h1>You arrived</h1></body></html>
"""


class _Handler(SimpleHTTPRequestHandler):
    def do_GET(self):  # noqa: N802 - stdlib naming
        body = SECOND if self.path.startswith("/second") else PAGE
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # noqa: D102 - silence the test server
        pass


def chromium_available() -> bool:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return False

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            browser.close()
        return True
    except Exception:
        return False


needs_browser = pytest.mark.skipif(
    not chromium_available(), reason="Chromium is not installed (playwright install chromium)"
)


@pytest.fixture
def local_site():
    server = HTTPServer(("127.0.0.1", 0), partial(_Handler))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    yield f"http://127.0.0.1:{server.server_port}"

    server.shutdown()
    server.server_close()


@pytest.fixture
def allow_local(monkeypatch, tmp_path):
    """Permit 127.0.0.1 for these tests only, and sandbox screenshots."""
    settings = get_settings()
    monkeypatch.setattr(settings, "browser_allow_private", True, raising=False)
    monkeypatch.setattr(settings, "browser_allowed_domains", "", raising=False)
    monkeypatch.setattr(settings, "browser_blocked_domains", "", raising=False)
    monkeypatch.setattr(settings, "browser_enabled", True, raising=False)
    monkeypatch.setattr(settings, "tools_data_dir", str(tmp_path), raising=False)


@pytest.fixture
async def browser_run(allow_local):
    """A run id whose session is torn down afterwards."""
    run_id = "test-browser-run"
    yield run_id
    await sessions.close(run_id)


@needs_browser
@pytest.mark.timeout(120)
async def test_open_extract_click_and_screenshot(local_site, browser_run, tmp_path):
    ctx = context(browser_run)

    opened = await BrowserOpenTool().execute({"url": local_site}, ctx)
    assert opened["title"] == "Test Page"
    assert "Hello from agent-os" in opened["text"]

    # Extract by selector.
    extracted = await BrowserExtractTool().execute({"selector": "p.item"}, ctx)
    assert extracted["count"] == 2
    assert extracted["values"] == ["First item", "Second item"]

    # Extract an attribute.
    href = await BrowserExtractTool().execute({"selector": "#go", "attribute": "href"}, ctx)
    assert href["values"][0].endswith("/second.html")

    # Type into a field.
    typed = await BrowserTypeTool().execute({"selector": "#field", "text": "hello"}, ctx)
    assert typed["navigated"] is False

    value = await BrowserExtractTool().execute({"selector": "#field", "attribute": "value"}, ctx)
    assert value["values"] == ["hello"]

    # Screenshot lands in the workspace sandbox, not in the model's context.
    shot = await BrowserScreenshotTool().execute({"filename": "page.png"}, ctx)
    assert shot["path"] == "screenshots/page.png"
    assert shot["bytes"] > 0
    assert (tmp_path / "ws-1" / "screenshots" / "page.png").exists()

    # Clicking navigates, and the session carries state across tool calls.
    clicked = await BrowserClickTool().execute({"selector": "#go"}, ctx)
    assert clicked["navigated"] is True
    assert clicked["title"] == "Second Page"


@needs_browser
@pytest.mark.timeout(120)
async def test_a_missing_element_is_a_tool_error_not_a_crash(local_site, browser_run):
    ctx = context(browser_run)
    await BrowserOpenTool().execute({"url": local_site}, ctx)

    with pytest.raises(ToolError, match="Could not click"):
        await BrowserClickTool().execute({"selector": "#does-not-exist"}, ctx)

    # An unmatched selector is an empty result, not an error.
    empty = await BrowserExtractTool().execute({"selector": ".nothing"}, ctx)
    assert empty["count"] == 0
    assert empty["note"]


@needs_browser
@pytest.mark.timeout(120)
async def test_a_screenshot_filename_cannot_escape_the_sandbox(local_site, browser_run):
    ctx = context(browser_run)
    await BrowserOpenTool().execute({"url": local_site}, ctx)

    with pytest.raises(ToolError):
        await BrowserScreenshotTool().execute({"filename": "../../escaped.png"}, ctx)


@needs_browser
@pytest.mark.timeout(120)
async def test_sessions_are_isolated_and_reclaimed(local_site, allow_local):
    """Each run browses in its own context; nothing is shared."""
    first, second = "run-a", "run-b"

    try:
        await BrowserOpenTool().execute({"url": local_site}, context(first))
        await BrowserOpenTool().execute({"url": f"{local_site}/second.html"}, context(second))

        assert sessions.active_count() == 2

        a = await BrowserExtractTool().execute({"selector": "h1"}, context(first))
        b = await BrowserExtractTool().execute({"selector": "h1"}, context(second))

        assert a["values"] == ["Hello from agent-os"]
        assert b["values"] == ["You arrived"]
    finally:
        await sessions.close(first)
        await sessions.close(second)

    assert sessions.active_count() == 0


@needs_browser
@pytest.mark.timeout(120)
async def test_the_session_cap_is_enforced(local_site, allow_local, monkeypatch):
    monkeypatch.setattr(get_settings(), "browser_max_sessions", 1, raising=False)

    try:
        await BrowserOpenTool().execute({"url": local_site}, context("cap-a"))

        with pytest.raises(ToolError, match="Too many browser sessions"):
            await BrowserOpenTool().execute({"url": local_site}, context("cap-b"))
    finally:
        await sessions.close("cap-a")
        await sessions.close("cap-b")


@needs_browser
@pytest.mark.timeout(120)
async def test_a_blocked_domain_is_refused_before_navigating(local_site, allow_local, monkeypatch):
    monkeypatch.setattr(get_settings(), "browser_blocked_domains", "127.0.0.1", raising=False)

    with pytest.raises(ToolError, match="blocked"):
        await BrowserOpenTool().execute({"url": local_site}, context("blocked-run"))

    # Nothing was launched.
    assert sessions.active_count() == 0
