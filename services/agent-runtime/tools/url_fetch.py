"""URL fetching (roadmap Section 3, Phase 2: "Web search and URL fetching").

Section 7 - "Never expose unrestricted host access to an agent" - applies to
the network, not just the filesystem. A URL supplied by a model is untrusted
input, and without checks it is a server-side request forgery primitive: an
agent could ask for http://169.254.169.254/ (cloud metadata), or reach into a
private network the runtime happens to sit in.

So every hop is validated: scheme, then the resolved IP of the host, on the
initial request and on every redirect.
"""

from __future__ import annotations

import ipaddress
import re
import socket
from typing import Any
from urllib.parse import urlparse

import httpx

from config import get_settings
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError

ALLOWED_SCHEMES = ("http", "https")
MAX_REDIRECTS = 5

_SCRIPT_STYLE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
_TAG = re.compile(r"<[^>]+>")
_WHITESPACE = re.compile(r"\n\s*\n\s*\n+")
_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)


#: RFC 6052's well-known NAT64 prefix. An ISP running DNS64 answers AAAA
#: queries for IPv4-only sites with 64:ff9b::<ipv4>; Python classes the whole
#: range as reserved, which would block most of the web on such a network.
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def _embedded_ipv4(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> ipaddress.IPv4Address | None:
    """The IPv4 address an IPv6 address stands for, if it is a translation of one."""
    if not isinstance(ip, ipaddress.IPv6Address):
        return None
    if ip.ipv4_mapped is not None:
        return ip.ipv4_mapped
    if ip in _NAT64:
        return ipaddress.IPv4Address(int(ip) & 0xFFFF_FFFF)
    return None


def _is_blocked_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Any address that is not ordinary public internet.

    A NAT64 or IPv4-mapped address is judged by the IPv4 address it carries, so
    64:ff9b::7f00:1 is still loopback while 64:ff9b::<public ip> is allowed.
    """
    embedded = _embedded_ipv4(ip)
    if embedded is not None:
        return _is_blocked_ip(embedded)

    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local  # includes 169.254.169.254, the metadata endpoint
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def assert_url_allowed(url: str) -> None:
    """Raise ToolError unless `url` is a public http(s) address.

    Resolves the hostname and checks *every* address it maps to: a name with
    one public and one private A record must not be usable to slip through.
    """
    parsed = urlparse(url)

    if parsed.scheme.lower() not in ALLOWED_SCHEMES:
        raise ToolError(f"Only {' and '.join(ALLOWED_SCHEMES)} URLs are allowed.")

    host = parsed.hostname
    if not host:
        raise ToolError("URL has no host.")

    if get_settings().url_fetch_allow_private:
        return

    try:
        resolved = socket.getaddrinfo(host, parsed.port or 0, proto=socket.IPPROTO_TCP)
    except socket.gaierror as error:
        raise ToolError(f"Could not resolve host: {host}") from error

    for entry in resolved:
        address = entry[4][0]
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            continue

        if _is_blocked_ip(ip):
            raise ToolError(
                f"Refusing to fetch {host}: it resolves to a private or reserved address."
            )


def html_to_text(html: str) -> str:
    """Strip markup down to something worth putting in a context window."""
    without_code = _SCRIPT_STYLE.sub(" ", html)
    text = _TAG.sub(" ", without_code)

    replacements = {
        "&nbsp;": " ",
        "&amp;": "&",
        "&lt;": "<",
        "&gt;": ">",
        "&quot;": '"',
        "&#39;": "'",
    }
    for entity, character in replacements.items():
        text = text.replace(entity, character)

    lines = [line.strip() for line in text.splitlines()]
    return _WHITESPACE.sub("\n\n", "\n".join(line for line in lines if line)).strip()


class UrlFetchTool(AgentTool):
    name = "url_fetch"
    description = (
        "Fetch a public web page or API response and return its text. "
        "HTML is reduced to readable text."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "Absolute http or https URL."},
            "raw": {
                "type": "boolean",
                "description": "Return the body unprocessed instead of extracting text.",
            },
        },
        "required": ["url"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 30_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        url = (input.get("url") or "").strip()
        if not url:
            raise ToolError("`url` is required.")

        settings = get_settings()
        assert_url_allowed(url)

        # Redirects are followed manually so each hop can be re-validated; an
        # allowed URL redirecting to 127.0.0.1 is the classic bypass.
        current = url
        response: httpx.Response | None = None

        async with httpx.AsyncClient(
            timeout=settings.url_fetch_timeout_s,
            follow_redirects=False,
            headers={"User-Agent": "agent-os/0.1 (+https://github.com/agent-os)"},
        ) as client:
            for _ in range(MAX_REDIRECTS + 1):
                try:
                    response = await client.get(current)
                except httpx.HTTPError as error:
                    raise ToolError(f"Request failed: {error}") from error

                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        raise ToolError("Redirect without a Location header.")

                    current = str(response.url.join(location))
                    assert_url_allowed(current)
                    continue

                break
            else:
                raise ToolError(f"Too many redirects (limit {MAX_REDIRECTS}).")

        assert response is not None

        if response.status_code >= 400:
            raise ToolError(f"Request returned {response.status_code}.")

        body = response.content[: settings.url_fetch_max_bytes]
        truncated = len(response.content) > settings.url_fetch_max_bytes
        content_type = response.headers.get("content-type", "")

        try:
            text = body.decode(response.encoding or "utf-8", errors="replace")
        except (LookupError, UnicodeDecodeError):
            text = body.decode("utf-8", errors="replace")

        title = None
        if "html" in content_type.lower():
            match = _TITLE.search(text)
            if match:
                title = html_to_text(match.group(1))[:200]
            if not input.get("raw"):
                text = html_to_text(text)

        return {
            "url": current,
            "finalUrl": str(response.url),
            "status": response.status_code,
            "contentType": content_type,
            "title": title,
            "content": text,
            "truncated": truncated,
        }
