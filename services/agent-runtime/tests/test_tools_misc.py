"""Calculator, data processing, web search, URL fetch and code execution.

The security-relevant assertions here are the calculator refusing anything that
is not arithmetic, url_fetch refusing private addresses (Section 7: no
unrestricted host access), and code_execute refusing to run without Docker
rather than falling back to the host.
"""

from __future__ import annotations

import httpx
import pytest

from config import get_settings
from tools.base import ToolContext, ToolError
from tools.calculator import CalculatorTool
from tools.code_exec import CodeExecutionTool, build_command
from tools.data import DataProcessingTool
from tools.url_fetch import UrlFetchTool, assert_url_allowed, html_to_text
from tools.web_search import DuckDuckGoProvider, WebSearchTool


def context(workspace: str = "ws-1") -> ToolContext:
    return ToolContext(run_id="r", workspace_id=workspace, agent_id="a", iteration=1)


# ===========================================================================
# Calculator
# ===========================================================================


@pytest.mark.parametrize(
    ("expression", "expected"),
    [
        ("2 + 3 * 4", 14),
        ("(2 + 3) * 4", 20),
        ("10 / 4", 2.5),
        ("10 // 4", 2),
        ("10 % 3", 1),
        ("2 ** 10", 1024),
        ("-5 + 2", -3),
        ("sqrt(16)", 4.0),
        ("round(3.14159, 2)", 3.14),
        ("max(1, 7, 3)", 7),
        ("sum([1, 2, 3])", 6),
    ],
)
async def test_calculator_arithmetic(expression, expected):
    result = await CalculatorTool().execute({"expression": expression}, context())
    assert result["result"] == expected


async def test_calculator_knows_pi():
    result = await CalculatorTool().execute({"expression": "round(pi, 4)"}, context())
    assert result["result"] == 3.1416


@pytest.mark.parametrize(
    "expression",
    [
        "__import__('os').system('ls')",
        "open('/etc/passwd').read()",
        "().__class__.__bases__",
        "exec('x=1')",
        "lambda: 1",
        "[x for x in range(10)]",
        "os.getcwd()",
        "'a' * 5",
    ],
)
async def test_calculator_refuses_anything_that_is_not_arithmetic(expression):
    """No eval anywhere: only allowlisted AST nodes evaluate."""
    with pytest.raises(ToolError):
        await CalculatorTool().execute({"expression": expression}, context())


async def test_calculator_rejects_division_by_zero():
    with pytest.raises(ToolError, match="zero"):
        await CalculatorTool().execute({"expression": "1/0"}, context())


async def test_calculator_caps_the_exponent():
    """9**9**9 would hang the process long before any timeout fired."""
    with pytest.raises(ToolError, match="too large"):
        await CalculatorTool().execute({"expression": "9 ** 99999"}, context())


# ===========================================================================
# Data processing
# ===========================================================================

CSV = "name,team,score\nada,alpha,90\ngrace,beta,75\nalan,alpha,60\n"


async def test_data_summary():
    result = await DataProcessingTool().execute(
        {"operation": "summary", "content": CSV}, context()
    )

    assert result["rowCount"] == 3
    score = next(column for column in result["columns"] if column["name"] == "score")
    assert score["numeric"] is True
    assert score["max"] == 90


async def test_data_filter():
    result = await DataProcessingTool().execute(
        {
            "operation": "filter",
            "content": CSV,
            "column": "score",
            "comparator": "gte",
            "value": 75,
        },
        context(),
    )

    assert result["rowCount"] == 2
    assert {row["name"] for row in result["rows"]} == {"ada", "grace"}


async def test_data_sort_descending():
    result = await DataProcessingTool().execute(
        {"operation": "sort", "content": CSV, "column": "score", "descending": True},
        context(),
    )

    assert [row["name"] for row in result["rows"]] == ["ada", "grace", "alan"]


async def test_data_aggregate_grouped():
    result = await DataProcessingTool().execute(
        {
            "operation": "aggregate",
            "content": CSV,
            "aggregation": "mean",
            "column": "score",
            "group_by": "team",
        },
        context(),
    )

    groups = {group["key"]: group["value"] for group in result["groups"]}
    assert groups["alpha"] == 75.0
    assert groups["beta"] == 75.0


async def test_data_reads_json():
    result = await DataProcessingTool().execute(
        {"operation": "summary", "content": '[{"a": 1}, {"a": 2}]', "format": "json"},
        context(),
    )
    assert result["rowCount"] == 2


async def test_data_rejects_unknown_column():
    with pytest.raises(ToolError, match="Unknown column"):
        await DataProcessingTool().execute(
            {"operation": "sort", "content": CSV, "column": "nope"}, context()
        )


async def test_data_rejects_malformed_json():
    with pytest.raises(ToolError, match="Invalid JSON"):
        await DataProcessingTool().execute(
            {"operation": "summary", "content": "{not json", "format": "json"}, context()
        )


async def test_data_path_escape_is_refused():
    with pytest.raises(ToolError):
        await DataProcessingTool().execute(
            {"operation": "summary", "path": "../../etc/passwd"}, context()
        )


# ===========================================================================
# URL fetch - Section 7
# ===========================================================================


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://localhost:8000/",
        "http://169.254.169.254/latest/meta-data/",  # cloud metadata endpoint
        "http://10.0.0.5/internal",
        "http://192.168.1.1/",
        "http://[::1]/",
    ],
)
def test_private_and_loopback_addresses_are_refused(url, monkeypatch):
    monkeypatch.setattr(get_settings(), "url_fetch_allow_private", False, raising=False)

    with pytest.raises(ToolError):
        assert_url_allowed(url)


@pytest.mark.parametrize(
    ("address", "blocked"),
    [
        # NAT64 (DNS64 ISPs) and IPv4-mapped addresses are judged by the IPv4
        # address they carry: public stays allowed, internal stays refused.
        ("64:ff9b::17d1:f864", False),   # 23.209.248.100
        ("64:ff9b::7f00:1", True),       # 127.0.0.1
        ("64:ff9b::a9fe:a9fe", True),    # 169.254.169.254, cloud metadata
        ("64:ff9b::a00:5", True),        # 10.0.0.5
        ("::ffff:8.8.8.8", False),
        ("::ffff:192.168.1.1", True),
    ],
)
def test_translated_ipv6_addresses_are_judged_by_their_ipv4(address, blocked):
    import ipaddress

    from tools.url_fetch import _is_blocked_ip

    assert _is_blocked_ip(ipaddress.ip_address(address)) is blocked


def test_a_nat64_answer_for_a_public_site_is_allowed(monkeypatch):
    monkeypatch.setattr(get_settings(), "url_fetch_allow_private", False, raising=False)
    monkeypatch.setattr(
        "tools.url_fetch.socket.getaddrinfo",
        lambda *a, **k: [
            (None, None, None, "", ("23.209.248.100", 443)),
            (None, None, None, "", ("64:ff9b::17d1:f864", 443, 0, 0)),
        ],
    )
    assert_url_allowed("https://www.infosys.com/")


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.com/x", "gopher://x/"])
def test_non_http_schemes_are_refused(url):
    with pytest.raises(ToolError, match="http"):
        assert_url_allowed(url)


def test_public_addresses_are_allowed():
    # 93.184.216.34 is example.com; resolution happens for real here.
    assert_url_allowed("https://example.com/")


def test_html_is_reduced_to_text():
    html = """
    <html><head><title>Hi</title><style>p{color:red}</style></head>
    <body><script>alert(1)</script><p>Hello &amp; welcome</p></body></html>
    """
    text = html_to_text(html)

    assert "Hello & welcome" in text
    assert "alert" not in text
    assert "color:red" not in text


async def test_url_fetch_refuses_a_private_target_before_connecting(monkeypatch):
    monkeypatch.setattr(get_settings(), "url_fetch_allow_private", False, raising=False)

    with pytest.raises(ToolError):
        await UrlFetchTool().execute({"url": "http://127.0.0.1:1/"}, context())


# ===========================================================================
# Web search
# ===========================================================================


async def test_duckduckgo_results_are_parsed_and_unwrapped(monkeypatch):
    html = """
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">
        First &amp; Best
      </a>
      <a class="result__snippet">A <b>snippet</b> here</a>
    </div>
    """

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html)

    class PatchedClient(httpx.AsyncClient):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr("tools.web_search.httpx.AsyncClient", PatchedClient)

    results = await DuckDuckGoProvider().search("test", 5)

    assert results[0]["title"] == "First & Best"
    assert results[0]["url"] == "https://example.com/a"
    assert results[0]["snippet"] == "A snippet here"


async def test_web_search_uses_an_injected_provider():
    class FakeProvider:
        async def search(self, query: str, limit: int):
            return [{"title": "t", "url": "https://x.test", "snippet": "s"}][:limit]

    result = await WebSearchTool(provider=FakeProvider()).execute(
        {"query": "agents", "limit": 1}, context()
    )

    assert result["count"] == 1
    assert result["query"] == "agents"


async def test_web_search_requires_a_query():
    with pytest.raises(ToolError, match="required"):
        await WebSearchTool(provider=None).execute({"query": "  "}, context())


# ===========================================================================
# Code execution - Section 7
# ===========================================================================


def test_docker_command_applies_every_section_7_limit():
    command = build_command("print(1)", get_settings())
    joined = " ".join(command)

    assert command[0:2] == ["docker", "run"]
    assert "--network=none" in joined          # network limit
    assert "--memory=256m" in joined           # memory limit
    assert "--cpus=0.5" in joined              # CPU limit
    assert "--pids-limit=128" in joined        # fork-bomb containment
    assert "timeout" in command                # time limit, in-container
    assert "--read-only" in joined
    assert "--cap-drop=ALL" in joined
    assert "--security-opt=no-new-privileges" in joined
    assert "--user=65534:65534" in joined      # not root


def test_no_host_path_is_mounted_into_the_sandbox():
    """A volume mount would hand executed code the workspace filesystem."""
    joined = " ".join(build_command("print(1)", get_settings()))

    assert "-v" not in build_command("print(1)", get_settings())
    assert "--volume" not in joined
    assert "--mount" not in joined


async def test_execution_is_refused_when_docker_is_missing(monkeypatch):
    """Section 7 allows no unsandboxed fallback."""
    monkeypatch.setattr("tools.code_exec.docker_available", lambda: False)

    with pytest.raises(ToolError, match="Docker"):
        await CodeExecutionTool().execute({"code": "print(1)"}, context())


async def test_execution_can_be_disabled(monkeypatch):
    monkeypatch.setattr(get_settings(), "code_exec_enabled", False, raising=False)

    with pytest.raises(ToolError, match="disabled"):
        await CodeExecutionTool().execute({"code": "print(1)"}, context())


async def test_empty_code_is_refused():
    with pytest.raises(ToolError, match="required"):
        await CodeExecutionTool().execute({"code": "   "}, context())


def test_code_execution_declares_write_mode():
    """Sandboxed or not, running code is not a read operation."""
    assert CodeExecutionTool().default_permissions.mode == "write"


def test_timeout_and_memory_kills_are_told_apart(monkeypatch):
    """Both can surface as 137; reporting an OOM as a timeout misleads the model."""
    settings = get_settings()
    monkeypatch.setattr(settings, "code_exec_timeout_s", 30, raising=False)
    classify = CodeExecutionTool._classify

    # `timeout` sending SIGTERM: unambiguous.
    timed_out, note = classify(124, 30.2, settings)
    assert timed_out is True
    assert "time limit" in note

    # SIGKILL at the deadline: `timeout` escalating.
    timed_out, note = classify(137, 30.5, settings)
    assert timed_out is True
    assert "time limit" in note

    # SIGKILL long before the deadline: the kernel OOM killer.
    timed_out, note = classify(137, 1.2, settings)
    assert timed_out is False
    assert "memory" in note

    # An ordinary failure needs no explanation.
    assert classify(1, 0.4, settings) == (False, None)
    assert classify(0, 0.4, settings) == (False, None)


def test_docker_daemon_failure_is_recognised():
    """A dead daemon must not look like the program's own exit code."""
    from tools.code_exec import _is_docker_failure

    assert _is_docker_failure('docker: error during connect: Head "http://..."')
    assert _is_docker_failure("Cannot connect to the Docker daemon at unix:///var/run/docker.sock")
    assert _is_docker_failure("Unable to find image 'python:3.12-slim' locally")
    assert not _is_docker_failure("Traceback (most recent call last): NameError")
