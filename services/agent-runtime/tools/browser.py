"""Browser tools (roadmap Section 3 Phase 5; Section 8: Playwright).

> Playwright-based browser tool
> Open URL, click, type, extract and screenshot
> Browser task execution with controlled permissions

A browser is the widest capability an agent gets: it can reach any address the
runtime can reach, and clicking is an action on someone else's system. Section
7 therefore applies twice over, and three things bound it:

- **Where it may go.** Every navigation goes through the same private-address
  check as `url_fetch` (no loopback, no RFC1918, no cloud metadata), plus an
  optional domain allow/deny list.
- **What it may do.** Navigation, extraction and screenshots are reads.
  Clicking and typing are writes, because both act on a remote system.
- **How long it may live.** One page per run, reclaimed when the run ends or
  after an idle timeout, with a cap on concurrent sessions.

Screenshots are written into the Step 3 workspace file sandbox and returned as
a path. Returning base64 would put a megabyte of image into the model's
context for no benefit.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlparse

from config import Settings, get_settings
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.sandbox import SandboxError
from tools.storage import get_storage, normalise_key
from tools.url_fetch import assert_url_allowed

logger = logging.getLogger(__name__)

SCREENSHOT_DIR = "screenshots"
MAX_SELECTOR_CHARS = 500
MAX_TYPE_CHARS = 10_000

_SCRIPT_STYLE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)


def _split_domains(value: str) -> list[str]:
    return [entry.strip().lower() for entry in value.split(",") if entry.strip()]


def _host_matches(host: str, domain: str) -> bool:
    """True for an exact host match or any subdomain of it."""
    host = host.lower()
    return host == domain or host.endswith(f".{domain}")


def assert_domain_allowed(url: str, settings: Settings) -> None:
    """Section 7's tool-level allow/deny, applied to navigation.

    Checked on the URL the agent asked for *and* on wherever it ends up, since
    a permitted page can redirect anywhere.
    """
    host = (urlparse(url).hostname or "").lower()
    if not host:
        raise ToolError("URL has no host.")

    for blocked in _split_domains(settings.browser_blocked_domains):
        if _host_matches(host, blocked):
            raise ToolError(f"Browsing {host} is blocked by policy.")

    allowed = _split_domains(settings.browser_allowed_domains)
    if allowed and not any(_host_matches(host, domain) for domain in allowed):
        raise ToolError(
            f"Browsing {host} is not permitted. Allowed: {', '.join(allowed)}"
        )


def assert_navigation_allowed(url: str, settings: Settings | None = None) -> None:
    """Both halves of the navigation policy, in one call."""
    settings = settings or get_settings()

    # Same private-address policy as url_fetch: an agent must not be able to
    # reach the cloud metadata endpoint or a service on the host network just
    # because it used a browser instead of an HTTP client.
    if not settings.browser_allow_private:
        assert_url_allowed(url)
    elif urlparse(url).scheme.lower() not in ("http", "https"):
        # file:// would hand the agent the runtime's filesystem.
        raise ToolError("Only http and https URLs can be opened.")

    assert_domain_allowed(url, settings)


@dataclass
class BrowserSession:
    """One browser page, belonging to one run."""

    run_id: str
    playwright: Any = None
    browser: Any = None
    context: Any = None
    page: Any = None
    last_used: float = field(default_factory=time.monotonic)

    def touch(self) -> None:
        self.last_used = time.monotonic()

    async def close(self) -> None:
        for closer in (self.context, self.browser):
            if closer is not None:
                try:
                    await closer.close()
                except Exception:  # noqa: BLE001 - teardown must not raise
                    logger.debug("Browser teardown error", exc_info=True)

        if self.playwright is not None:
            try:
                await self.playwright.stop()
            except Exception:  # noqa: BLE001
                logger.debug("Playwright stop error", exc_info=True)

        self.playwright = self.browser = self.context = self.page = None


class BrowserSessionManager:
    """Keeps one session per run, and reclaims them.

    A run that opens a page and then fails would otherwise leak a Chromium
    process, which is why closing is driven by the run's lifecycle rather than
    by the agent remembering to close.
    """

    def __init__(self) -> None:
        self._sessions: dict[str, BrowserSession] = {}
        self._lock = asyncio.Lock()

    async def get(self, run_id: str) -> BrowserSession:
        settings = get_settings()

        async with self._lock:
            await self._reclaim_idle(settings)

            session = self._sessions.get(run_id)
            if session is not None:
                session.touch()
                return session

            if len(self._sessions) >= settings.browser_max_sessions:
                raise ToolError(
                    "Too many browser sessions are open. Try again in a moment."
                )

            session = BrowserSession(run_id=run_id)
            self._sessions[run_id] = session

        await self._start(session, settings)
        return session

    async def _start(self, session: BrowserSession, settings: Settings) -> None:
        try:
            from playwright.async_api import async_playwright
        except ImportError as error:
            raise ToolError(
                "Browser tools are unavailable: Playwright is not installed in the "
                "agent runtime."
            ) from error

        try:
            session.playwright = await async_playwright().start()
            session.browser = await session.playwright.chromium.launch(
                headless=settings.browser_headless,
                args=["--disable-dev-shm-usage", "--no-sandbox"],
            )
            # A fresh context per run, so one run's cookies and storage are
            # never visible to another.
            session.context = await session.browser.new_context(
                accept_downloads=False,
                java_script_enabled=True,
                user_agent="Mozilla/5.0 (compatible; agent-os/0.1)",
            )
            session.context.set_default_timeout(settings.browser_action_timeout_s * 1000)
            session.context.set_default_navigation_timeout(settings.browser_nav_timeout_s * 1000)
            session.page = await session.context.new_page()
        except ToolError:
            raise
        except Exception as error:  # noqa: BLE001
            await session.close()
            async with self._lock:
                self._sessions.pop(session.run_id, None)
            raise ToolError(f"Could not start the browser: {error}") from error

    async def _reclaim_idle(self, settings: Settings) -> None:
        now = time.monotonic()
        stale = [
            run_id
            for run_id, session in self._sessions.items()
            if now - session.last_used > settings.browser_session_idle_s
        ]

        for run_id in stale:
            session = self._sessions.pop(run_id)
            logger.info("Reclaiming idle browser session for run %s", run_id)
            await session.close()

    async def close(self, run_id: str) -> None:
        """Called when a run ends, whatever its outcome."""
        async with self._lock:
            session = self._sessions.pop(run_id, None)

        if session is not None:
            await session.close()

    async def close_all(self) -> None:
        async with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()

        for session in sessions:
            await session.close()

    def active_count(self) -> int:
        return len(self._sessions)


# One manager per runtime process; main.py closes a run's session when the
# run's stream ends.
sessions = BrowserSessionManager()


class _BrowserTool(AgentTool):
    """Shared plumbing for the Phase 5 tools."""

    default_timeout_ms = 60_000

    async def _page(self, context: ToolContext):
        settings = get_settings()
        if not settings.browser_enabled:
            raise ToolError("Browser tools are disabled on this runtime.")

        session = await sessions.get(context.run_id)
        if session.page is None:
            raise ToolError("The browser session is not available.")
        return session.page

    @staticmethod
    def _selector(input: dict[str, Any]) -> str:
        selector = (input.get("selector") or "").strip()
        if not selector:
            raise ToolError("`selector` is required.")
        if len(selector) > MAX_SELECTOR_CHARS:
            raise ToolError("`selector` is too long.")
        return selector

    @staticmethod
    async def _describe(page) -> dict[str, Any]:
        return {"url": page.url, "title": await page.title()}


class BrowserOpenTool(_BrowserTool):
    name = "browser_open"
    description = (
        "Open a URL in the browser and return the page title and visible text. "
        "The page stays open for follow-up clicks, typing and screenshots."
    )
    input_schema = {
        "type": "object",
        "properties": {"url": {"type": "string", "description": "Absolute http or https URL."}},
        "required": ["url"],
    }
    default_permissions = ToolPermissions(mode="read")

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        url = (input.get("url") or "").strip()
        if not url:
            raise ToolError("`url` is required.")

        settings = get_settings()
        assert_navigation_allowed(url, settings)

        page = await self._page(context)

        try:
            response = await page.goto(url, wait_until="domcontentloaded")
        except Exception as error:  # noqa: BLE001 - Playwright raises broadly
            raise ToolError(f"Could not open the page: {error}") from error

        # A permitted page can redirect anywhere, so the destination is
        # checked too - the same bypass url_fetch guards against.
        assert_navigation_allowed(page.url, settings)

        text = await _visible_text(page, settings)

        return {
            **await self._describe(page),
            "status": response.status if response else None,
            "text": text,
        }


class BrowserClickTool(_BrowserTool):
    name = "browser_click"
    description = (
        "Click an element on the current page, given a CSS selector or a text= selector."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "selector": {
                "type": "string",
                "description": 'CSS selector, or text="Sign in" to match by label.',
            }
        },
        "required": ["selector"],
    }
    # Section 7: clicking acts on a remote system - it can submit a form,
    # place an order or delete something.
    default_permissions = ToolPermissions(mode="write")

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        selector = self._selector(input)
        page = await self._page(context)
        before = page.url

        try:
            await page.click(selector)
        except Exception as error:  # noqa: BLE001
            raise ToolError(f"Could not click '{selector}': {error}") from error

        # A click can navigate; give the page a moment, then re-check policy.
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=5000)
        except Exception:  # noqa: BLE001 - no navigation is the common case
            pass

        if page.url != before:
            assert_navigation_allowed(page.url, get_settings())

        return {**await self._describe(page), "navigated": page.url != before}


class BrowserTypeTool(_BrowserTool):
    name = "browser_type"
    description = "Type text into an input or textarea on the current page."
    input_schema = {
        "type": "object",
        "properties": {
            "selector": {"type": "string", "description": "CSS selector for the field."},
            "text": {"type": "string", "description": "Text to type."},
            "submit": {
                "type": "boolean",
                "description": "Press Enter afterwards. Defaults to false.",
            },
        },
        "required": ["selector", "text"],
    }
    # Typing is how credentials and form data reach a remote system.
    default_permissions = ToolPermissions(mode="write")

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        selector = self._selector(input)
        text = input.get("text")

        if not isinstance(text, str):
            raise ToolError("`text` must be a string.")
        if len(text) > MAX_TYPE_CHARS:
            raise ToolError(f"`text` must be under {MAX_TYPE_CHARS} characters.")

        page = await self._page(context)
        before = page.url

        try:
            await page.fill(selector, text)
            if input.get("submit"):
                await page.press(selector, "Enter")
                try:
                    await page.wait_for_load_state("domcontentloaded", timeout=5000)
                except Exception:  # noqa: BLE001
                    pass
        except ToolError:
            raise
        except Exception as error:  # noqa: BLE001
            raise ToolError(f"Could not type into '{selector}': {error}") from error

        if page.url != before:
            assert_navigation_allowed(page.url, get_settings())

        return {**await self._describe(page), "navigated": page.url != before}


class BrowserExtractTool(_BrowserTool):
    name = "browser_extract"
    description = (
        "Extract text from the current page, or from the elements matching a selector. "
        "Use this to read a page after opening or interacting with it."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "selector": {
                "type": "string",
                "description": "Optional CSS selector. Omit to extract the whole page.",
            },
            "attribute": {
                "type": "string",
                "description": "Read this attribute instead of the text, e.g. href.",
            },
        },
    }
    default_permissions = ToolPermissions(mode="read")

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        page = await self._page(context)
        settings = get_settings()
        selector = (input.get("selector") or "").strip()

        if not selector:
            return {**await self._describe(page), "text": await _visible_text(page, settings)}

        attribute = (input.get("attribute") or "").strip()

        try:
            elements = await page.query_selector_all(selector)
        except Exception as error:  # noqa: BLE001
            raise ToolError(f"Invalid selector '{selector}': {error}") from error

        values: list[str] = []
        for element in elements[:200]:
            value = await _read(element, attribute)
            if value:
                values.append(value.strip())

        return {
            **await self._describe(page),
            "selector": selector,
            "count": len(values),
            "values": values,
            "note": "No elements matched that selector." if not values else None,
        }


class BrowserScreenshotTool(_BrowserTool):
    name = "browser_screenshot"
    description = (
        "Capture a screenshot of the current page. Saved to the workspace file area; "
        "the returned path can be read or attached later."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "filename": {
                "type": "string",
                "description": "Optional name, e.g. results.png. Defaults to a timestamp.",
            },
            "full_page": {
                "type": "boolean",
                "description": "Capture the whole scrollable page. Defaults to false.",
            },
        },
    }
    default_permissions = ToolPermissions(mode="read")

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        page = await self._page(context)

        raw_name = (input.get("filename") or "").strip() or f"{int(time.time() * 1000)}.png"
        if not raw_name.lower().endswith(".png"):
            raw_name = f"{raw_name}.png"

        # Goes through the Step 3 sandbox like any other file write, so a
        # crafted filename cannot escape the workspace.
        try:
            key = normalise_key(f"{SCREENSHOT_DIR}/{raw_name}")
        except SandboxError as error:
            raise ToolError(str(error)) from error

        # Captured to memory rather than to a path: Playwright can only write
        # to a local file, and on the S3 backend there is no local file to
        # write to. A screenshot is bounded by the viewport, so holding one
        # in memory is fine.
        try:
            payload = await page.screenshot(full_page=bool(input.get("full_page")))
        except Exception as error:  # noqa: BLE001
            raise ToolError(f"Could not capture a screenshot: {error}") from error

        written = get_storage().write(context.workspace_id, key, payload)

        return {
            **await self._describe(page),
            "path": key,
            "bytes": written,
        }


async def _read(element, attribute: str) -> str | None:
    """Read one value from an element.

    `value` is read from the live DOM property, not the HTML attribute. After
    typing into a field the attribute still holds the page's original markup,
    so an agent that types and then reads the field back would get nothing —
    or worse, the stale value — and conclude its typing had failed.
    """
    if not attribute:
        return await element.inner_text()

    if attribute == "value":
        try:
            return await element.input_value()
        except Exception:  # noqa: BLE001 - not a form control
            pass

    return await element.get_attribute(attribute)


async def _visible_text(page, settings: Settings) -> str:
    """The page's readable text, bounded so it cannot flood the context."""
    try:
        text = await page.inner_text("body")
    except Exception:  # noqa: BLE001 - a page with no body, or a PDF viewer
        try:
            html = await page.content()
        except Exception:  # noqa: BLE001
            return ""
        text = _SCRIPT_STYLE.sub(" ", html)

    text = re.sub(r"\n\s*\n\s*\n+", "\n\n", text).strip()

    limit = settings.browser_max_text_chars
    if len(text) > limit:
        return text[:limit] + "\n...[truncated]"
    return text


def build_browser_tools() -> list[AgentTool]:
    return [
        BrowserOpenTool(),
        BrowserClickTool(),
        BrowserTypeTool(),
        BrowserExtractTool(),
        BrowserScreenshotTool(),
    ]
