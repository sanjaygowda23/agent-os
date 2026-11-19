"""Runtime configuration.

Mirrors packages/config on the Node side: every Section 13 choice (which
gateway, which base URL) is an environment variable, never a constant.
"""

from __future__ import annotations

import sys
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICE_ROOT = Path(__file__).resolve().parent

# Section 9 puts the MCP integration in `mcp/`. That directory must not become
# a Python package named `mcp`, or it would shadow the MCP SDK's own top-level
# `mcp` module and make the SDK unreachable (verified: a regular package in
# site-packages loses to a regular package earlier on sys.path).
#
# So the directory stays where Section 9 wants it, has no __init__.py, and its
# modules are given distinct names (`mcp_client`, `mcp_tool`, `mcp_manager`)
# reachable by putting the directory itself on the path. Both import cleanly.
_MCP_DIR = str(SERVICE_ROOT / "mcp")
if _MCP_DIR not in sys.path:
    sys.path.append(_MCP_DIR)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Section 8/13: OpenRouter behind a provider abstraction. Section 8 asks
    # for "model flexibility", so the abstraction routes per model rather than
    # pinning the whole runtime to one gateway - `provider` in
    # packages/llm/models.json selects which of these serves a given model.
    # All of them speak the OpenAI-compatible wire format, so one client covers
    # them; only the base URL and key differ.
    openrouter_api_key: str = ""
    llm_base_url: str = "https://openrouter.ai/api/v1"
    llm_default_model: str = ""

    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"

    google_api_key: str = ""
    google_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai"

    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"

    def gateway_for(self, provider: str) -> tuple[str, str]:
        """The base URL and API key serving a provider.

        Raises nothing: an unknown provider falls back to the default gateway,
        so a catalog entry with a typo degrades to a clear auth error rather
        than a crash at import time.
        """
        gateways = {
            "openrouter": (self.llm_base_url, self.openrouter_api_key),
            "groq": (self.groq_base_url, self.groq_api_key),
            "google": (self.google_base_url, self.google_api_key),
            "openai": (self.openai_base_url, self.openai_api_key),
        }
        return gateways.get(provider, (self.llm_base_url, self.openrouter_api_key))

    agent_runtime_host: str = "0.0.0.0"
    agent_runtime_port: int = 8000

    # Per-request ceiling on a single LLM call.
    llm_request_timeout_s: float = 120.0

    # Retries for a rate-limited (429) or briefly unavailable (5xx) gateway,
    # made only before any of the reply has streamed. A wait the gateway asks
    # for beyond llm_retry_max_wait_s is not attempted - that is a daily
    # quota, not a per-minute one, and waiting would only fail later.
    llm_max_retries: int = 2
    llm_retry_max_wait_s: float = 30.0

    # --- Memory / RAG (Section 3 Phase 4, Section 13) ----------------------

    # "openai_compatible" (default) talks the OpenAI /embeddings format, which
    # Ollama, LM Studio and text-embeddings-inference all speak. "hashing" is
    # a non-semantic stand-in for tests and offline development.
    embedding_provider: str = "openai_compatible"
    embedding_base_url: str = "http://localhost:11434/v1"
    embedding_model: str = "nomic-embed-text"
    embedding_api_key: str = ""
    embedding_timeout_s: float = 60.0
    # Must match vector(N) in the latest embedding migration (0008); changing
    # it needs a migration, because the width is a schema contract.
    embedding_dim: int = 1024
    # Ask the model for exactly `embedding_dim` numbers. OpenAI's
    # text-embedding-3 models are 1536/3072 wide by default but accept a
    # `dimensions` field; Ollama and Voyage do not, so this is opt-in.
    embedding_request_dimensions: bool = False

    # The control plane, for retrieval callbacks. The runtime holds no database
    # connection (decisions/0005), so vector search goes back through the API.
    api_internal_url: str = "http://localhost:4000"
    # Shared secret for those internal endpoints.
    internal_api_token: str = ""

    # How much retrieved context is injected into a run by default.
    memory_top_k: int = 5
    knowledge_top_k: int = 5

    # --- Human-in-the-loop approvals (Section 7, Section 3 Phase 7) -------

    # How long a run will wait at a gated tool call before giving up. A run
    # holding resources indefinitely because nobody looked is worse than one
    # that fails and can be retried.
    approval_timeout_s: float = 900.0
    approval_poll_interval_s: float = 2.0

    # --- Tools (Section 3 Phase 2, Section 7) ------------------------------

    # Root of the per-workspace file sandbox. Every file tool is confined to
    # <tools_data_dir>/<workspace_id>. See decisions/0007.
    tools_data_dir: str = str(REPO_ROOT / ".data" / "workspaces")

    # --- Object storage (Section 8) ---------------------------------------

    # "local" keeps files under tools_data_dir, which needs no credentials and
    # is what the tests run against. "s3" sends them to any S3-compatible
    # bucket - Backblaze B2, Cloudflare R2, MinIO, AWS - so moving to object
    # storage is a URL and a pair of keys rather than a code change.
    storage_backend: str = "local"
    s3_bucket: str = ""
    # Backblaze B2: https://s3.<region>.backblazeb2.com
    s3_endpoint: str = ""
    s3_region: str = "us-east-005"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    # Keys are <s3_prefix>/<workspace_id>/<path>, so one bucket can be shared
    # with something else without the two colliding.
    s3_prefix: str = "workspaces"
    # B2, R2 and MinIO address buckets by path; virtual-host style would make
    # the bucket a subdomain, which those endpoints do not serve.
    s3_force_path_style: bool = True

    # Web search provider. "duckduckgo" needs no key; "tavily" and "brave" do.
    search_provider: str = "duckduckgo"
    search_api_key: str = ""
    search_max_results: int = 5

    # Market data (tools/market_data.py). Prices and history come from Yahoo
    # Finance's public chart endpoint, which needs no key but is unofficial
    # and delayed. Fundamentals need an Alpha Vantage key; without one the
    # fundamentals tool reports UNAVAILABLE rather than guessing.
    market_data_enabled: bool = True
    alpha_vantage_api_key: str = ""
    market_data_timeout_s: float = 15.0
    # Fundamentals change quarterly and the free Alpha Vantage tier allows 25
    # requests a day, so they are cached; prices are never cached.
    fundamentals_cache_ttl_s: int = 6 * 60 * 60
    # A quote older than this is flagged stale. Four days covers a weekend
    # plus a market holiday.
    market_data_stale_after_s: int = 4 * 24 * 60 * 60

    # URL fetch limits. Section 7: never unrestricted host access - private
    # address ranges are refused, see tools/url_fetch.py.
    url_fetch_max_bytes: int = 2_000_000
    url_fetch_timeout_s: float = 20.0
    # Set true ONLY for local development against a local server.
    url_fetch_allow_private: bool = False

    # --- Browser (Section 3 Phase 5, Section 8: Playwright) ---------------

    browser_enabled: bool = True
    # Headful browsing needs a display and is not what a server runs.
    browser_headless: bool = True
    browser_nav_timeout_s: float = 30.0
    browser_action_timeout_s: float = 15.0
    # One live browser per run; this caps how many runs may browse at once.
    browser_max_sessions: int = 4
    # A session left open by an abandoned run is reclaimed after this.
    browser_session_idle_s: float = 300.0
    # Section 7, "controlled permissions": when set, the browser may visit
    # only these domains (subdomains included). Empty means any public site.
    browser_allowed_domains: str = ""
    browser_blocked_domains: str = ""
    # Extracted page text is fed to the model, so it must be bounded.
    browser_max_text_chars: int = 20_000
    # Set true ONLY to browse a local server in development.
    browser_allow_private: bool = False

    # Code execution sandbox (Section 7: isolated Docker containers with CPU,
    # memory, network and time limits). See decisions/0008.
    code_exec_enabled: bool = True
    code_exec_image: str = "python:3.12-slim"
    code_exec_timeout_s: int = 30
    code_exec_memory: str = "256m"
    code_exec_cpus: str = "0.5"
    code_exec_pids_limit: int = 128
    # Section 7: no network for executed code unless deliberately enabled.
    code_exec_network: str = "none"
    code_exec_max_output_chars: int = 20_000

    # Sent by OpenRouter's convention for attribution; harmless elsewhere.
    app_url: str = "http://localhost:3000"
    app_title: str = "agent-os"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
