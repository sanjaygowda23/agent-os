"""Stock market data tools, against mocked providers.

No test here touches the network. The cases mirror the failure list the tools
must survive: invalid symbols, missing data, rate limits, auth failures,
timeouts, incomplete statements, stale prices and provider outages - and in
every one the result is an explicit error or UNAVAILABLE, never a number.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
import pytest

from config import get_settings
from schemas import RetryPolicy, ToolDefinition
from tools import market_data as md
from tools.base import ToolContext
from tools.registry import ToolRegistry

SECRET = "SECRET-KEY-123"
DAY = 86_400
# A Monday, 10:00 UTC (15:30 IST) - after the NSE close.
MARKET_TIME = int(datetime(2026, 11, 9, 10, 0, tzinfo=timezone.utc).timestamp())


def context() -> ToolContext:
    return ToolContext(run_id="r", workspace_id="ws", agent_id="a", iteration=1)


def chart(
    closes: list[float | None],
    *,
    symbol: str = "RELIANCE.NS",
    market_time: int = MARKET_TIME,
    volume: int = 1_000,
) -> dict[str, Any]:
    """A Yahoo chart payload: one candle per day ending on `market_time`'s day."""
    n = len(closes)
    stamps = [market_time - (n - 1 - i) * DAY - 6 * 3600 for i in range(n)]
    present = [c for c in closes if c is not None]
    return {
        "chart": {
            "result": [
                {
                    "meta": {
                        "symbol": symbol,
                        "longName": "Test Industries",
                        "currency": "INR",
                        "fullExchangeName": "NSE",
                        "exchangeTimezoneName": "Asia/Kolkata",
                        "gmtoffset": 19_800,
                        "regularMarketTime": market_time,
                        "regularMarketPrice": present[-1],
                        "regularMarketDayHigh": present[-1] + 1,
                        "regularMarketDayLow": present[-1] - 1,
                        "regularMarketVolume": volume,
                        "fiftyTwoWeekHigh": max(present),
                        "fiftyTwoWeekLow": min(present),
                    },
                    "timestamp": stamps,
                    "indicators": {
                        "quote": [
                            {
                                "open": closes,
                                "high": [None if c is None else c + 1 for c in closes],
                                "low": [None if c is None else c - 1 for c in closes],
                                "close": closes,
                                "volume": [None if c is None else volume for c in closes],
                            }
                        ],
                        "adjclose": [{"adjclose": closes}],
                    },
                }
            ],
            "error": None,
        }
    }


def yahoo(handler) -> md.YahooChartProvider:
    return md.YahooChartProvider(transport=httpx.MockTransport(handler))


def respond(payload: dict[str, Any], status: int = 200):
    return lambda request: httpx.Response(status, json=payload)


@pytest.fixture(autouse=True)
def fresh_cache(monkeypatch):
    monkeypatch.setattr(md, "_fundamentals_cache", md._TtlCache())
    monkeypatch.setattr(get_settings(), "alpha_vantage_api_key", "", raising=False)


@pytest.fixture
def frozen_now(monkeypatch):
    now = datetime.fromtimestamp(MARKET_TIME + 3600, tz=timezone.utc)
    monkeypatch.setattr(md, "utc_now", lambda: now)
    return now


# ===========================================================================
# Symbols
# ===========================================================================


@pytest.mark.parametrize(
    ("symbol", "exchange", "expected"),
    [
        ("RELIANCE", "NSE", "RELIANCE.NS"),
        ("reliance", "nse", "RELIANCE.NS"),
        ("NSE:RELIANCE", None, "RELIANCE.NS"),
        ("RELIANCE.NS", None, "RELIANCE.NS"),
        ("RELIANCE", "BSE", "RELIANCE.BO"),
        ("AAPL", None, "AAPL"),
        ("AAPL", "NASDAQ", "AAPL"),
        ("M&M", "NSE", "M&M.NS"),
        ("BAJAJ-AUTO", "NSE", "BAJAJ-AUTO.NS"),
    ],
)
def test_symbols_resolve(symbol, exchange, expected):
    assert md.resolve_symbol(symbol, exchange) == expected


@pytest.mark.parametrize(
    ("symbol", "exchange"),
    [("", None), ("RELIANCE", "LSEX"), ("DROP TABLE;", None), ("A" * 30, None), ("../etc", None)],
)
def test_bad_symbols_are_refused(symbol, exchange):
    with pytest.raises(md.MarketDataError):
        md.resolve_symbol(symbol, exchange)


# ===========================================================================
# Quotes
# ===========================================================================


async def test_quote_reports_price_change_and_provenance(frozen_now):
    tool = md.StockQuoteTool(prices=yahoo(respond(chart([100.0, 102.0, 105.0]))))
    result = await tool.execute({"symbol": "RELIANCE", "exchange": "NSE"}, context())

    assert result["price"] == 105.0
    assert result["previous_close"] == 102.0
    assert result["change"] == 3.0
    assert result["change_pct"] == pytest.approx(2.94)
    assert result["currency"] == "INR"
    assert result["provider"] == "Yahoo Finance"
    assert result["market_time"] == "2026-11-09T10:00:00+00:00"
    assert result["retrieved_at"] == md.iso(frozen_now)
    assert result["is_real_time"] is False
    assert result["stale"] is False


async def test_empty_holiday_rows_are_skipped(frozen_now):
    tool = md.StockQuoteTool(prices=yahoo(respond(chart([100.0, None, 105.0]))))
    result = await tool.execute({"symbol": "RELIANCE.NS"}, context())
    # The null row is not a session; the previous close is the one before it.
    assert result["previous_close"] == 100.0


async def test_an_empty_latest_candle_is_completed_from_the_quote(frozen_now):
    """Yahoo leaves today's candle empty after the close; the quote has the day."""
    payload = chart([100.0, 102.0, None])
    meta = payload["chart"]["result"][0]["meta"]
    meta.update(regularMarketPrice=104.0, regularMarketDayHigh=106.0, regularMarketDayLow=101.0)

    tool = md.TechnicalIndicatorsTool(prices=yahoo(respond(payload)))
    result = await tool.execute({"symbol": "RELIANCE.NS"}, context())

    assert result["as_of"] == "2026-11-09"
    assert result["last_close"] == 104.0
    assert result["observations"] == 3
    assert any("taken from the provider's quote" in warning for warning in result["warnings"])

    quote = await md.StockQuoteTool(prices=yahoo(respond(payload))).execute(
        {"symbol": "RELIANCE.NS"}, context()
    )
    assert quote["previous_close"] == 102.0
    assert quote["price"] == 104.0


async def test_thin_provider_history_is_flagged(frozen_now):
    tool = md.HistoricalPricesTool(prices=yahoo(respond(chart([100.0]))))
    result = await tool.execute({"symbol": "RELIANCE", "exchange": "BSE", "period": "1y"}, context())
    assert any("only 1 daily session" in warning for warning in result["warnings"])


async def test_an_old_quote_is_flagged_stale(monkeypatch):
    monkeypatch.setattr(
        md, "utc_now", lambda: datetime.fromtimestamp(MARKET_TIME + 6 * DAY, tz=timezone.utc)
    )
    tool = md.StockQuoteTool(prices=yahoo(respond(chart([100.0, 101.0]))))
    result = await tool.execute({"symbol": "RELIANCE.NS"}, context())

    assert result["stale"] is True
    assert any("days old" in warning for warning in result["warnings"])


async def test_invalid_ticker_is_reported_not_invented():
    payload = {"chart": {"result": None, "error": {"code": "Not Found", "description": "No data found"}}}
    tool = md.StockQuoteTool(prices=yahoo(respond(payload, status=404)))

    with pytest.raises(md.MarketDataError, match="No market data found for 'INVALIDSTOCK123'"):
        await tool.execute({"symbol": "INVALIDSTOCK123"}, context())


@pytest.mark.parametrize("status", [429, 500, 503])
async def test_rate_limits_and_outages_are_transient(status):
    tool = md.StockQuoteTool(prices=yahoo(respond({}, status=status)))
    with pytest.raises(md.TransientMarketDataError):
        await tool.execute({"symbol": "AAPL"}, context())


async def test_auth_refusal_is_permanent():
    tool = md.StockQuoteTool(prices=yahoo(respond({}, status=401)))
    with pytest.raises(md.MarketDataError, match="UNAVAILABLE"):
        await tool.execute({"symbol": "AAPL"}, context())


async def test_timeout_is_transient():
    def handler(request):
        raise httpx.ReadTimeout("slow", request=request)

    tool = md.StockQuoteTool(prices=yahoo(handler))
    with pytest.raises(md.TransientMarketDataError, match="did not respond"):
        await tool.execute({"symbol": "AAPL"}, context())


async def test_provider_outage_through_the_registry_is_a_failed_result():
    """Test 6: the model receives an error, after retries - never a value."""
    calls = 0

    def handler(request):
        nonlocal calls
        calls += 1
        return httpx.Response(503)

    registry = ToolRegistry([md.StockQuoteTool(prices=yahoo(handler))])
    result = await registry.execute(
        definition=ToolDefinition(
            name="get_stock_quote", retry_policy=RetryPolicy(max_attempts=2, backoff_ms=0)
        ),
        arguments={"symbol": "RELIANCE", "exchange": "NSE"},
        context=context(),
    )

    assert result.ok is False
    assert "unavailable" in result.error.lower()
    assert "Do not call this tool again" in result.error
    assert result.result is None
    assert calls == 2


# ===========================================================================
# History and indicators
# ===========================================================================


async def test_history_summary_and_row_cap(frozen_now):
    closes = [100.0 + i for i in range(60)]
    tool = md.HistoricalPricesTool(prices=yahoo(respond(chart(closes))))
    result = await tool.execute({"symbol": "RELIANCE.NS", "period": "3mo", "max_rows": 5}, context())

    assert result["sessions"] == 60
    assert len(result["candles"]) == 5
    assert result["candles"][-1][4] == 159.0
    assert result["period_return_pct"] == pytest.approx(59.0)


async def test_history_rejects_unknown_periods():
    tool = md.HistoricalPricesTool(prices=yahoo(respond(chart([1.0, 2.0]))))
    with pytest.raises(md.MarketDataError, match="period"):
        await tool.execute({"symbol": "AAPL", "period": "10y"}, context())


async def test_indicators_are_computed_from_the_candles(frozen_now):
    closes = [100.0 + (i % 10) + i * 0.1 for i in range(300)]
    tool = md.TechnicalIndicatorsTool(prices=yahoo(respond(chart(closes))))
    result = await tool.execute({"symbol": "RELIANCE.NS"}, context())

    from tools import market_indicators as ind

    assert result["observations"] == 300
    assert result["sma_200"] == pytest.approx(ind.sma(closes, 200), abs=1e-4)
    assert result["rsi_14"] == pytest.approx(ind.rsi(closes, 14), abs=0.01)
    assert result["macd_12_26_9"]["macd"] == pytest.approx(ind.macd(closes).macd, abs=1e-4)
    assert isinstance(result["support_levels"], list)
    assert result["provider"] == "Yahoo Finance"
    assert "methodology" in result


async def test_short_history_marks_long_indicators_unavailable(frozen_now):
    tool = md.TechnicalIndicatorsTool(prices=yahoo(respond(chart([100.0 + i for i in range(30)]))))
    result = await tool.execute({"symbol": "NEWIPO.NS"}, context())

    assert result["sma_200"]["status"] == md.UNAVAILABLE
    assert "200" in result["sma_200"]["reason"]
    assert result["macd_12_26_9"]["status"] == md.UNAVAILABLE
    assert isinstance(result["rsi_14"], float)
    assert any("Only 30 daily closes" in warning for warning in result["warnings"])


async def test_a_large_unexplained_jump_is_flagged(frozen_now):
    closes = [100.0] * 20 + [50.0] * 20  # a 2:1 split the provider did not adjust
    tool = md.TechnicalIndicatorsTool(prices=yahoo(respond(chart(closes))))
    result = await tool.execute({"symbol": "RELIANCE.NS"}, context())
    assert any("corporate action" in warning for warning in result["warnings"])


# ===========================================================================
# Fundamentals
# ===========================================================================

OVERVIEW = {
    "Symbol": "IBM",
    "Name": "International Business Machines",
    "Exchange": "NYSE",
    "Currency": "USD",
    "Sector": "TECHNOLOGY",
    "TrailingPE": "20.5",
    "PriceToBookRatio": "6.1",
    "ReturnOnEquityTTM": "0.25",
    "ProfitMargin": "0.1",
    "OperatingMarginTTM": "0.15",
    "AnalystTargetPrice": "999",
    "ForwardPE": "None",
}


def statements(balance_date: str = "2025-12-31") -> dict[str, dict[str, Any]]:
    def income(date: str, revenue: str, net: str) -> dict[str, str]:
        return {
            "fiscalDateEnding": date,
            "reportedCurrency": "USD",
            "totalRevenue": revenue,
            "netIncome": net,
            "operatingIncome": "200",
            "ebit": "220",
            "ebitda": "300",
        }

    quarters = [
        income(d, "250", "25")
        for d in ("2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31", "2025-09-30")
    ]
    quarters[4]["totalRevenue"] = "200"
    return {
        "INCOME_STATEMENT": {
            "annualReports": [income("2025-12-31", "1000", "100"), income("2024-12-31", "800", "80")],
            "quarterlyReports": quarters,
        },
        "BALANCE_SHEET": {
            "annualReports": [
                {
                    "fiscalDateEnding": balance_date,
                    "shortLongTermDebtTotal": "500",
                    "totalShareholderEquity": "250",
                    "totalAssets": "1500",
                    "totalCurrentLiabilities": "400",
                }
            ],
            "quarterlyReports": [],
        },
        "CASH_FLOW": {
            "annualReports": [
                {"fiscalDateEnding": "2025-12-31", "operatingCashflow": "180", "capitalExpenditures": "60"}
            ],
            "quarterlyReports": [],
        },
    }


def alpha_vantage(payloads: dict[str, Any], seen: list[str] | None = None) -> md.AlphaVantageProvider:
    def handler(request: httpx.Request) -> httpx.Response:
        function = request.url.params["function"]
        if seen is not None:
            seen.append(function)
        return httpx.Response(200, json=payloads[function])

    return md.AlphaVantageProvider(SECRET, transport=httpx.MockTransport(handler))


async def test_fundamentals_without_a_key_are_unavailable():
    tool = md.CompanyFundamentalsTool()
    with pytest.raises(md.MarketDataError, match="UNAVAILABLE"):
        await tool.execute({"symbol": "AAPL"}, context())


async def test_fundamentals_are_computed_per_matching_period():
    tool = md.CompanyFundamentalsTool(fundamentals=alpha_vantage({"OVERVIEW": OVERVIEW, **statements()}))
    result = await tool.execute({"symbol": "IBM"}, context())

    annual = result["latest_annual"]
    assert annual["fiscal_date_ending"] == "2025-12-31"
    assert annual["revenue_growth_yoy_pct"] == 25.0          # 1000 vs 800
    assert annual["net_profit_margin_pct"] == 10.0           # 100 / 1000
    assert annual["operating_margin_pct"] == 20.0            # 200 / 1000
    assert annual["balance_sheet"]["debt_to_equity"] == 2.0  # 500 / 250
    assert annual["roce_pct"] == 20.0                        # 220 / (1500 - 400)
    assert annual["free_cash_flow"] == 120.0                 # 180 - 60

    quarter = result["latest_quarter"]
    assert quarter["compared_with"] == "2025-09-30"          # same quarter, prior year
    assert quarter["revenue_growth_yoy_pct"] == 25.0          # 250 vs 200

    assert result["valuation_ttm"]["pe_trailing"] == 20.5
    assert result["valuation_ttm"]["pe_forward"]["status"] == md.UNAVAILABLE
    assert result["profitability_ttm"]["return_on_equity_ttm_pct"] == 25.0
    assert "999" not in str(result)                          # analyst target excluded
    assert SECRET not in str(result)


async def test_statements_from_different_periods_are_not_combined():
    payloads = {"OVERVIEW": OVERVIEW, **statements(balance_date="2024-12-31")}
    tool = md.CompanyFundamentalsTool(fundamentals=alpha_vantage(payloads))
    result = await tool.execute({"symbol": "IBM"}, context())

    assert result["latest_annual"]["balance_sheet"]["status"] == md.UNAVAILABLE
    assert result["latest_annual"]["revenue"] == 1000.0


async def test_fundamentals_are_cached():
    seen: list[str] = []
    tool = md.CompanyFundamentalsTool(fundamentals=alpha_vantage({"OVERVIEW": OVERVIEW, **statements()}, seen))
    await tool.execute({"symbol": "IBM"}, context())
    again = await tool.execute({"symbol": "IBM"}, context())

    assert len(seen) == 4
    assert "cache" in again


@pytest.mark.parametrize(
    ("payload", "match"),
    [
        ({"Note": "Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day."}, "limit"),
        ({"Information": "The **demo** API key is for demo purposes only."}, "API key"),
        ({"Error Message": "Invalid API call."}, "no data"),
        ({}, "no fundamentals"),
    ],
)
async def test_alpha_vantage_failures_are_explicit(payload, match):
    tool = md.CompanyFundamentalsTool(fundamentals=alpha_vantage({"OVERVIEW": payload}))
    with pytest.raises(md.MarketDataError, match=match):
        await tool.execute({"symbol": "RELIANCE", "exchange": "NSE"}, context())


async def test_the_api_key_never_appears_in_an_error():
    def handler(request):
        raise httpx.ConnectError(f"could not connect to {request.url}", request=request)

    provider = md.AlphaVantageProvider(SECRET, transport=httpx.MockTransport(handler))
    with pytest.raises(md.TransientMarketDataError) as caught:
        await provider.call("OVERVIEW", "IBM", 5)

    assert SECRET not in str(caught.value)


# ===========================================================================
# Comparison
# ===========================================================================


async def test_compare_reports_per_stock_failures(frozen_now):
    def handler(request: httpx.Request) -> httpx.Response:
        if "INVALID" in request.url.path:
            return httpx.Response(404, json={"chart": {"result": None, "error": {"code": "Not Found"}}})
        symbol = request.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, json=chart([100.0 + i for i in range(260)], symbol=symbol))

    tool = md.CompareStocksTool(prices=yahoo(handler))
    result = await tool.execute({"symbols": ["TCS", "INFY", "INVALID"], "exchange": "NSE"}, context())

    rows = {row["symbol"]: row for row in result["stocks"]}
    assert rows["TCS.NS"]["price"] == 359.0
    assert rows["TCS.NS"]["previous_close"] == 358.0
    assert [entry["symbol"] for entry in result["rankings"]["return_1m_pct"]] == ["TCS.NS", "INFY.NS"]
    assert rows["INFY.NS"]["fundamentals"]["status"] == md.UNAVAILABLE
    assert "No market data found" in rows["INVALID.NS"]["error"]


def test_rankings_order_best_first_and_skip_missing_values():
    rows = [
        {"symbol": "TCS", "returns_pct": {"1m": 6.09}, "historical_volatility_1y_annualised_pct": 29.9},
        {"symbol": "INFY", "returns_pct": {"1m": 7.48}, "historical_volatility_1y_annualised_pct": 31.9},
        {"symbol": "HCL", "returns_pct": {"1m": md.UNAVAILABLE}, "historical_volatility_1y_annualised_pct": 30.9},
        {"symbol": "BAD", "error": "No market data found"},
    ]
    rankings = md.rank(rows)

    assert [e["symbol"] for e in rankings["return_1m_pct"]] == ["INFY", "TCS"]
    assert [e["symbol"] for e in rankings["volatility_1y_lowest_first"]] == ["TCS", "HCL", "INFY"]


async def test_compare_needs_two_to_five_symbols():
    tool = md.CompareStocksTool(prices=yahoo(respond({})))
    with pytest.raises(md.MarketDataError):
        await tool.execute({"symbols": ["TCS"]}, context())


def test_tools_are_registered_and_read_only():
    tools = md.build_market_data_tools()
    assert {tool.name for tool in tools} == {
        "get_stock_quote",
        "get_historical_prices",
        "get_technical_indicators",
        "get_company_fundamentals",
        "compare_stocks",
    }
    assert all(tool.default_permissions.mode == "read" for tool in tools)
