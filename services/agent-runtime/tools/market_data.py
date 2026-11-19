"""Stock market data tools.

Five read-only tools give an analyst agent verified numbers instead of
recollection:

- get_stock_quote            latest price, change, volume, 52-week range
- get_historical_prices      daily candles plus a period summary
- get_technical_indicators   RSI, MACD, SMA/EMA, volume averages, volatility,
                             support/resistance - computed here, deterministically,
                             by tools/market_indicators.py
- get_company_fundamentals   profile, valuation, profitability, statements
- compare_stocks             the same metrics, the same way, for 2-5 symbols

Providers
---------
Prices come from Yahoo Finance's public chart endpoint. It needs no key and
covers NSE (.NS), BSE (.BO) and US listings, but it is unofficial, delayed, and
not licensed for redistribution - fine for personal research, and every result
says where it came from. Fundamentals come from Alpha Vantage, which needs a
key (ALPHA_VANTAGE_API_KEY) and covers mainly US-listed companies.

Integrity rules this module enforces rather than leaving to the prompt:

- every result carries its provider, source, retrieval time and market time;
- a value that cannot be retrieved or computed is reported as UNAVAILABLE with
  a reason, never estimated;
- an old quote is flagged stale, and no quote is ever described as real-time;
- statement figures are only combined when they share a fiscal period;
- provider analyst price targets are deliberately not passed through: they
  arrive without an analyst, date or method.

API keys never leave this module: they go in request parameters only, and no
error message or `source` field includes the request URL.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from config import Settings, get_settings
from schemas import RetryPolicy, ToolPermissions
from tools import market_indicators as ind
from tools.base import AgentTool, ToolContext, ToolError

logger = logging.getLogger(__name__)

UNAVAILABLE = "UNAVAILABLE"

YAHOO_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
YAHOO_SOURCE = "Yahoo Finance chart API (query1.finance.yahoo.com/v8/finance/chart/{symbol})"
YAHOO_DELAY_NOTE = (
    "Delayed data from Yahoo Finance's free, unofficial endpoint - not a real-time "
    "quote. Exchange data may lag by 15 minutes or more during market hours."
)
ALPHA_VANTAGE_URL = "https://www.alphavantage.co/query"

_USER_AGENT = "Mozilla/5.0 (compatible; agent-os/0.1; +https://github.com/agent-os)"

# Exchange name -> Yahoo suffix. US listings carry no suffix.
EXCHANGE_SUFFIXES: dict[str, str] = {
    "NSE": ".NS",
    "BSE": ".BO",
    "NASDAQ": "",
    "NYSE": "",
    "AMEX": "",
    "NYSEARCA": "",
    "US": "",
}
_SYMBOL = re.compile(r"^[A-Z0-9&\-^=]{1,20}(\.[A-Z]{1,3})?$")
_PERIODS = ("1mo", "3mo", "6mo", "1y", "2y", "5y")


class MarketDataError(ToolError):
    """A permanent failure - bad symbol, no coverage, quota spent, auth refused.

    Reported to the model verbatim and not retried.
    """


class TransientMarketDataError(Exception):
    """A failure worth retrying - timeout, rate limit, 5xx, network error.

    Deliberately not a ToolError: the registry retries any other exception
    under the tool's retry policy. By the time the model reads the message the
    retries are spent, so it says so - otherwise a model keeps calling a down
    provider until the run's iteration limit and never writes a report.
    """

    GUIDANCE = (
        " The runtime has already retried. Do not call this tool again for the same "
        "symbol in this run: report the affected figures as UNAVAILABLE and continue."
    )

    def __init__(self, message: str) -> None:
        super().__init__(message + self.GUIDANCE)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso(moment: datetime | None) -> str | None:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds") if moment else None


def r(value: float | None, digits: int = 4) -> float | None:
    return None if value is None else round(value, digits)


def pct(value: float | None) -> float | None:
    """A fraction as a percentage, two decimals."""
    return None if value is None else round(value * 100, 2)


def unavailable(reason: str) -> dict[str, str]:
    return {"status": UNAVAILABLE, "reason": reason}


# ===========================================================================
# Symbols
# ===========================================================================


def resolve_symbol(symbol: str, exchange: str | None = None) -> str:
    """Normalise user input to a Yahoo symbol.

    Accepts "RELIANCE" + exchange "NSE", "NSE:RELIANCE", or "RELIANCE.NS".
    """
    raw = (symbol or "").strip().upper().replace(" ", "")
    if not raw:
        raise MarketDataError("`symbol` is required.")

    if ":" in raw:
        prefix, _, raw = raw.partition(":")
        exchange = exchange or prefix

    if exchange:
        key = exchange.strip().upper()
        if key not in EXCHANGE_SUFFIXES:
            supported = ", ".join(sorted(EXCHANGE_SUFFIXES))
            raise MarketDataError(f"Unsupported exchange '{exchange}'. Supported: {supported}.")
        if "." not in raw:
            raw += EXCHANGE_SUFFIXES[key]

    if not _SYMBOL.match(raw):
        raise MarketDataError(
            f"'{symbol}' is not a valid ticker symbol. Use the exchange ticker, "
            "e.g. RELIANCE with exchange NSE, or AAPL."
        )

    return raw


# ===========================================================================
# Price data (Yahoo Finance chart endpoint)
# ===========================================================================


@dataclass(frozen=True)
class Candle:
    day: date
    open: float | None
    high: float | None
    low: float | None
    close: float
    adj_close: float | None
    volume: int | None


@dataclass
class PriceHistory:
    symbol: str
    name: str | None
    currency: str | None
    exchange: str | None
    timezone_name: str | None
    gmtoffset: int
    market_time: datetime | None
    price: float | None
    day_high: float | None
    day_low: float | None
    volume: int | None
    fifty_two_week_high: float | None
    fifty_two_week_low: float | None
    session_start: datetime | None
    session_end: datetime | None
    candles: list[Candle]
    splits: list[dict[str, Any]] = field(default_factory=list)
    dropped_rows: int = 0
    #: The latest session's candle was completed from the quote fields.
    filled_from_quote: bool = False

    @property
    def source(self) -> str:
        return YAHOO_SOURCE.format(symbol=self.symbol)


def _ts(value: Any) -> datetime | None:
    return datetime.fromtimestamp(value, tz=timezone.utc) if isinstance(value, (int, float)) else None


class YahooChartProvider:
    name = "Yahoo Finance"

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._transport = transport

    async def history(self, symbol: str, period: str, timeout_s: float) -> PriceHistory:
        params = {
            "range": period,
            "interval": "1d",
            "events": "split,div",
            "includeAdjustedClose": "true",
        }

        try:
            async with httpx.AsyncClient(
                timeout=timeout_s, transport=self._transport, headers={"User-Agent": _USER_AGENT}
            ) as client:
                response = await client.get(YAHOO_CHART_URL.format(symbol=symbol), params=params)
        except httpx.TimeoutException as error:
            raise TransientMarketDataError(
                f"Yahoo Finance did not respond within {timeout_s:g}s for {symbol}."
            ) from error
        except httpx.HTTPError as error:
            # The type only - an httpx message can carry the URL.
            raise TransientMarketDataError(
                f"Network error reaching Yahoo Finance ({type(error).__name__})."
            ) from error

        if response.status_code == 429:
            raise TransientMarketDataError("Yahoo Finance rate limit reached (HTTP 429).")
        if response.status_code >= 500:
            raise TransientMarketDataError(f"Yahoo Finance is unavailable (HTTP {response.status_code}).")
        if response.status_code in (401, 403):
            raise MarketDataError(
                f"Yahoo Finance refused the request (HTTP {response.status_code}). "
                "Price data is UNAVAILABLE - do not estimate it."
            )

        try:
            chart = response.json().get("chart") or {}
        except ValueError as error:
            raise TransientMarketDataError("Yahoo Finance returned a response that is not JSON.") from error

        results = chart.get("result") or []
        if response.status_code == 404 or chart.get("error") or not results:
            raise MarketDataError(
                f"No market data found for '{symbol}'. The ticker may be wrong or delisted, "
                "or listed on another exchange (NSE tickers end in .NS, BSE in .BO; "
                "US tickers have no suffix)."
            )
        if response.status_code != 200:
            raise MarketDataError(f"Yahoo Finance returned HTTP {response.status_code} for '{symbol}'.")

        return parse_chart(symbol, results[0])


def parse_chart(symbol: str, result: dict[str, Any]) -> PriceHistory:
    meta = result.get("meta") or {}
    offset = int(meta.get("gmtoffset") or 0)
    timestamps = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    adjusted = ((result.get("indicators") or {}).get("adjclose") or [{}])[0].get("adjclose") or []

    def column(name: str) -> list[Any]:
        values = quote.get(name) or []
        return values + [None] * (len(timestamps) - len(values))

    opens, highs, lows, closes, volumes = (
        column(name) for name in ("open", "high", "low", "close", "volume")
    )
    adjusted = adjusted + [None] * (len(timestamps) - len(adjusted))

    market_time = _ts(meta.get("regularMarketTime"))
    market_day = (
        datetime.fromtimestamp(market_time.timestamp() + offset, tz=timezone.utc).date()
        if market_time
        else None
    )

    candles: list[Candle] = []
    dropped = 0
    filled_from_quote = False
    for i, stamp in enumerate(timestamps):
        day = datetime.fromtimestamp(stamp + offset, tz=timezone.utc).date()

        if closes[i] is None:
            # After the close Yahoo often leaves the latest session's candle
            # empty while its quote fields carry that session's price, range
            # and volume. Those are the provider's own figures for that day, so
            # the candle is completed from them rather than lost.
            if day == market_day and meta.get("regularMarketPrice") is not None:
                volume = meta.get("regularMarketVolume")
                candle = Candle(
                    day=day,
                    open=opens[i],
                    high=meta.get("regularMarketDayHigh"),
                    low=meta.get("regularMarketDayLow"),
                    close=float(meta["regularMarketPrice"]),
                    adj_close=None,
                    volume=int(volume) if volume is not None else None,
                )
                filled_from_quote = True
            else:
                # Empty rows for some holidays and halted sessions.
                dropped += 1
                continue
        else:
            candle = Candle(
                day=day,
                open=opens[i],
                high=highs[i],
                low=lows[i],
                close=float(closes[i]),
                adj_close=adjusted[i],
                volume=int(volumes[i]) if volumes[i] is not None else None,
            )
        # The same session can appear twice while the market is open.
        if candles and candles[-1].day == day:
            candles[-1] = candle
        else:
            candles.append(candle)

    splits = [
        {
            "date": iso(_ts(event.get("date"))),
            "ratio": f"{event.get('numerator')}:{event.get('denominator')}",
        }
        for event in ((result.get("events") or {}).get("splits") or {}).values()
    ]

    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}

    return PriceHistory(
        symbol=meta.get("symbol") or symbol,
        name=meta.get("longName") or meta.get("shortName"),
        currency=meta.get("currency"),
        exchange=meta.get("fullExchangeName") or meta.get("exchangeName"),
        timezone_name=meta.get("exchangeTimezoneName"),
        gmtoffset=offset,
        market_time=market_time,
        price=meta.get("regularMarketPrice"),
        day_high=meta.get("regularMarketDayHigh"),
        day_low=meta.get("regularMarketDayLow"),
        volume=meta.get("regularMarketVolume"),
        fifty_two_week_high=meta.get("fiftyTwoWeekHigh"),
        fifty_two_week_low=meta.get("fiftyTwoWeekLow"),
        session_start=_ts(regular.get("start")),
        session_end=_ts(regular.get("end")),
        candles=candles,
        splits=splits,
        dropped_rows=dropped,
        filled_from_quote=filled_from_quote,
    )


def _envelope(history: PriceHistory, provider: str, now: datetime) -> dict[str, Any]:
    return {
        "symbol": history.symbol,
        "name": history.name,
        "exchange": history.exchange,
        "currency": history.currency,
        "provider": provider,
        "source": history.source,
        "retrieved_at": iso(now),
        "market_time": iso(history.market_time),
        "data_delay": YAHOO_DELAY_NOTE,
    }


def freshness(history: PriceHistory, now: datetime, stale_after_s: int) -> tuple[dict[str, Any], list[str]]:
    warnings: list[str] = []
    info: dict[str, Any] = {"is_real_time": False}

    if history.market_time is None:
        info["age_seconds"] = None
        info["stale"] = True
        warnings.append("The provider did not report when this price was last updated.")
        return info, warnings

    age = (now - history.market_time).total_seconds()
    info["age_seconds"] = int(age)
    info["stale"] = age > stale_after_s

    if history.session_start and history.session_end:
        info["market_session"] = (
            "open" if history.session_start <= now <= history.session_end else "closed"
        )

    if info["stale"]:
        warnings.append(
            f"The latest price is {age / 86400:.1f} days old. The market may be closed "
            "or the stock may not be trading; do not present this as a current price."
        )
    elif info.get("market_session") == "closed":
        warnings.append("The market is closed; this is the last traded price, not a live one.")

    return info, warnings


def corporate_action_warnings(history: PriceHistory) -> list[str]:
    warnings: list[str] = []
    if history.splits:
        warnings.append(
            f"{len(history.splits)} stock split(s) in this window; Yahoo's prices are "
            "split-adjusted, so pre-split prices will not match what traded at the time."
        )
    for previous, current in zip(history.candles, history.candles[1:]):
        if previous.close and abs(current.close / previous.close - 1) > 0.35:
            warnings.append(
                f"Price moved {pct(current.close / previous.close - 1)}% on {current.day}. "
                "This may be an unadjusted corporate action; indicators spanning that "
                "date may be distorted."
            )
            break
    if history.dropped_rows:
        warnings.append(f"{history.dropped_rows} empty session(s) from the provider were skipped.")
    if history.filled_from_quote:
        warnings.append(
            f"The latest session ({history.candles[-1].day}) had no candle yet; its close, "
            "high, low and volume were taken from the provider's quote for that session."
        )
    return warnings


#: Roughly how many trading sessions each period should contain.
_EXPECTED_SESSIONS = {"5d": 4, "1mo": 19, "3mo": 58, "6mo": 118, "1y": 240, "2y": 480, "5y": 1200}


def coverage_warnings(history: PriceHistory, period: str) -> list[str]:
    expected = _EXPECTED_SESSIONS.get(period)
    have = len(history.candles)
    if expected and have < expected * 0.5:
        return [
            f"The provider returned only {have} daily session(s) for a {period} request "
            f"(about {expected} expected). Either the listing is recent or the provider's "
            "history for it is incomplete - for Indian stocks NSE (.NS) history is usually "
            "more complete than BSE (.BO). Do not treat missing sessions as flat prices."
        ]
    return []


def build_quote(history: PriceHistory, now: datetime, stale_after_s: int) -> dict[str, Any]:
    candles = history.candles
    if not candles and history.price is None:
        raise MarketDataError(f"The provider returned no prices for '{history.symbol}'.")

    price = history.price if history.price is not None else candles[-1].close

    # Previous close is the session before the one the latest price belongs to.
    previous_close = None
    if candles:
        market_day = (
            datetime.fromtimestamp(history.market_time.timestamp() + history.gmtoffset, tz=timezone.utc).date()
            if history.market_time
            else candles[-1].day
        )
        prior = [c for c in candles if c.day < market_day]
        previous_close = prior[-1].close if prior else None

    change = price - previous_close if previous_close else None
    info, warnings = freshness(history, now, stale_after_s)

    return {
        **_envelope(history, YahooChartProvider.name, now),
        "price": r(price),
        "previous_close": r(previous_close) if previous_close else UNAVAILABLE,
        "change": r(change) if change is not None else UNAVAILABLE,
        "change_pct": pct(change / previous_close) if change is not None else UNAVAILABLE,
        "day_high": r(history.day_high) if history.day_high is not None else UNAVAILABLE,
        "day_low": r(history.day_low) if history.day_low is not None else UNAVAILABLE,
        "volume": history.volume if history.volume is not None else UNAVAILABLE,
        "fifty_two_week_high": r(history.fifty_two_week_high)
        if history.fifty_two_week_high is not None
        else UNAVAILABLE,
        "fifty_two_week_low": r(history.fifty_two_week_low)
        if history.fifty_two_week_low is not None
        else UNAVAILABLE,
        **info,
        "warnings": warnings,
    }


# ===========================================================================
# Technical indicators
# ===========================================================================

#: SMA 200 needs 200 closes; Wilder RSI and the EMAs settle well inside two
#: years of daily data, which is what the indicators tool requests.
INDICATOR_PERIOD = "2y"
MIN_RECOMMENDED_OBSERVATIONS = 250


def _value(value: float | None, needed: int, have: int, digits: int = 4) -> Any:
    if value is None:
        return unavailable(f"needs at least {needed} daily closes; {have} available")
    return r(value, digits)


def compute_indicators(history: PriceHistory) -> dict[str, Any]:
    candles = history.candles
    closes = [c.close for c in candles]
    volumes = [float(c.volume) for c in candles if c.volume is not None]
    highs = [c.high if c.high is not None else c.close for c in candles]
    lows = [c.low if c.low is not None else c.close for c in candles]
    n = len(closes)
    last = closes[-1] if closes else None

    def position(level: float | None) -> str:
        if level is None or last is None:
            return UNAVAILABLE
        return "above" if last > level else "below" if last < level else "at"

    sma20, sma50, sma200 = ind.sma(closes, 20), ind.sma(closes, 50), ind.sma(closes, 200)
    rsi14 = ind.rsi(closes, 14)
    macd = ind.macd(closes, 12, 26, 9)
    levels = ind.support_resistance(highs, lows, closes)

    if rsi14 is None:
        rsi_zone = UNAVAILABLE
    elif rsi14 >= 70:
        rsi_zone = "overbought (>= 70)"
    elif rsi14 <= 30:
        rsi_zone = "oversold (<= 30)"
    else:
        rsi_zone = "neutral (30-70)"

    if levels is None:
        support = resistance = unavailable(f"needs at least 11 daily bars; {n} available")
    else:
        supports, resistances = levels
        support = [{"price": r(lv.price, 2), "touches": lv.touches} for lv in supports] or unavailable(
            "no swing low below the current price in the last 120 sessions"
        )
        resistance = [{"price": r(lv.price, 2), "touches": lv.touches} for lv in resistances] or unavailable(
            "no swing high above the current price in the last 120 sessions"
        )

    return {
        "as_of": candles[-1].day.isoformat() if candles else None,
        "last_close": r(last),
        "observations": n,
        "first_date": candles[0].day.isoformat() if candles else None,
        "rsi_14": _value(rsi14, 15, n, 2),
        "rsi_14_zone": rsi_zone,
        "macd_12_26_9": (
            {
                "macd": r(macd.macd),
                "signal": r(macd.signal),
                "histogram": r(macd.histogram),
                "macd_above_signal": macd.macd > macd.signal,
            }
            if macd
            else unavailable(f"needs at least 34 daily closes; {n} available")
        ),
        "sma_20": _value(sma20, 20, n),
        "sma_50": _value(sma50, 50, n),
        "sma_200": _value(sma200, 200, n),
        "ema_20": _value(ind.ema(closes, 20), 20, n),
        "price_vs_sma_50": position(sma50),
        "price_vs_sma_200": position(sma200),
        "golden_cross_state": (
            UNAVAILABLE
            if sma50 is None or sma200 is None
            else "SMA 50 above SMA 200" if sma50 > sma200 else "SMA 50 below SMA 200"
        ),
        "volume_avg_20": _value(ind.average(volumes, 20), 20, len(volumes), 0),
        "volume_avg_50": _value(ind.average(volumes, 50), 50, len(volumes), 0),
        "relative_volume_vs_20d": (
            r(volumes[-1] / ind.average(volumes, 20), 2)
            if volumes and ind.average(volumes, 20)
            else UNAVAILABLE
        ),
        "historical_volatility_20d_annualised_pct": pct(ind.historical_volatility(closes, 20))
        if ind.historical_volatility(closes, 20) is not None
        else unavailable(f"needs at least 21 daily closes; {n} available"),
        "historical_volatility_1y_annualised_pct": pct(ind.historical_volatility(closes, 252))
        if ind.historical_volatility(closes, 252) is not None
        else unavailable(f"needs at least 253 daily closes; {n} available"),
        "returns_pct": {
            label: pct(ind.period_return(closes, sessions))
            if ind.period_return(closes, sessions) is not None
            else UNAVAILABLE
            for label, sessions in (("1m", 21), ("3m", 63), ("6m", 126), ("1y", 252))
        },
        "support_levels": support,
        "resistance_levels": resistance,
        "methodology": {
            "prices": "Daily closes, split-adjusted by the provider",
            "rsi": "Wilder's RSI, 14 periods",
            "macd": "EMA(12) - EMA(26); signal EMA(9) of MACD; EMAs seeded with an SMA",
            "volatility": "Sample stdev of daily log returns x sqrt(252)",
            "support_resistance": (
                "Estimates: swing highs/lows (5 bars either side) over the last 120 "
                "sessions, merged within 1.5%. Not a forecast."
            ),
            "returns": "1m/3m/6m/1y = 21/63/126/252 trading sessions",
        },
    }


# ===========================================================================
# Fundamentals (Alpha Vantage)
# ===========================================================================


def _num(value: Any) -> float | None:
    if value in (None, "", "None", "-", "null"):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _ratio(numerator: float | None, denominator: float | None) -> float | None:
    if numerator is None or not denominator:
        return None
    return numerator / denominator


def _or_unavailable(value: Any, reason: str = "not reported by the provider") -> Any:
    return unavailable(reason) if value is None else value


def alpha_vantage_symbol(symbol: str) -> str:
    """Yahoo -> Alpha Vantage. AV uses .BSE for Bombay and has no NSE suffix."""
    if symbol.endswith(".BO"):
        return symbol[:-3] + ".BSE"
    if symbol.endswith(".NS"):
        return symbol[:-3] + ".BSE"
    return symbol


class AlphaVantageProvider:
    name = "Alpha Vantage"

    def __init__(self, api_key: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._api_key = api_key
        self._transport = transport

    @staticmethod
    def source(function: str, symbol: str) -> str:
        return f"Alpha Vantage {function} (alphavantage.co/query?function={function}&symbol={symbol})"

    async def call(self, function: str, symbol: str, timeout_s: float) -> dict[str, Any]:
        params = {"function": function, "symbol": symbol, "apikey": self._api_key}
        try:
            async with httpx.AsyncClient(timeout=timeout_s, transport=self._transport) as client:
                response = await client.get(ALPHA_VANTAGE_URL, params=params)
        except httpx.TimeoutException as error:
            raise TransientMarketDataError(
                f"Alpha Vantage did not respond within {timeout_s:g}s."
            ) from error
        except httpx.HTTPError as error:
            # Never str(error): the URL it may contain carries the API key.
            raise TransientMarketDataError(
                f"Network error reaching Alpha Vantage ({type(error).__name__})."
            ) from error

        if response.status_code >= 500:
            raise TransientMarketDataError(f"Alpha Vantage is unavailable (HTTP {response.status_code}).")
        if response.status_code != 200:
            raise MarketDataError(f"Alpha Vantage returned HTTP {response.status_code}.")

        try:
            payload = response.json()
        except ValueError as error:
            raise TransientMarketDataError("Alpha Vantage returned a response that is not JSON.") from error

        notice = str(payload.get("Note") or payload.get("Information") or "")
        if notice:
            lowered = notice.lower()
            if "api key" in lowered and ("invalid" in lowered or "demo" in lowered):
                raise MarketDataError(
                    "Alpha Vantage rejected the API key. Fundamentals are UNAVAILABLE; "
                    "check ALPHA_VANTAGE_API_KEY."
                )
            raise MarketDataError(
                "Alpha Vantage request limit reached (the free tier allows 25 requests a "
                "day). Fundamentals are UNAVAILABLE until it resets - do not estimate them."
            )
        if "Error Message" in payload:
            raise MarketDataError(f"Alpha Vantage has no data for '{symbol}'.")

        return payload


def _matching(reports: list[dict[str, Any]], fiscal_date: str) -> dict[str, Any] | None:
    return next((report for report in reports if report.get("fiscalDateEnding") == fiscal_date), None)


def _about_a_year_apart(a: str, b: str) -> bool:
    try:
        gap = (date.fromisoformat(a) - date.fromisoformat(b)).days
    except ValueError:
        return False
    return 350 <= gap <= 380


def statement_period(
    income: list[dict[str, Any]],
    balance: list[dict[str, Any]],
    cash: list[dict[str, Any]],
    *,
    annual: bool,
) -> dict[str, Any]:
    """Figures for the latest period, combining statements only on matching dates."""
    if not income:
        return unavailable("no income statement reported")

    latest = income[0]
    fiscal = latest.get("fiscalDateEnding", "")
    sheet = _matching(balance, fiscal)
    flows = _matching(cash, fiscal)

    revenue = _num(latest.get("totalRevenue"))
    net_income = _num(latest.get("netIncome"))
    operating_income = _num(latest.get("operatingIncome"))
    ebit = _num(latest.get("ebit"))

    # Year-over-year: the prior annual report, or the same quarter a year earlier.
    prior = income[1] if annual else (income[4] if len(income) > 4 else None)
    if prior is not None and not _about_a_year_apart(fiscal, prior.get("fiscalDateEnding", "")):
        prior = None
    prior_revenue = _num(prior.get("totalRevenue")) if prior else None
    prior_net = _num(prior.get("netIncome")) if prior else None

    period: dict[str, Any] = {
        "fiscal_date_ending": fiscal,
        "period": "annual" if annual else "quarterly",
        "currency": latest.get("reportedCurrency"),
        "revenue": _or_unavailable(revenue),
        "ebitda": _or_unavailable(_num(latest.get("ebitda"))),
        "ebit": _or_unavailable(ebit),
        "operating_income": _or_unavailable(operating_income),
        "net_income": _or_unavailable(net_income),
        "revenue_growth_yoy_pct": _or_unavailable(
            pct(_ratio(revenue - prior_revenue, prior_revenue)) if revenue is not None and prior_revenue else None,
            "no comparable prior-year period",
        ),
        "net_income_growth_yoy_pct": _or_unavailable(
            pct(_ratio(net_income - prior_net, abs(prior_net))) if net_income is not None and prior_net else None,
            "no comparable prior-year period",
        ),
        "compared_with": prior.get("fiscalDateEnding") if prior else None,
        "operating_margin_pct": _or_unavailable(pct(_ratio(operating_income, revenue))),
        "net_profit_margin_pct": _or_unavailable(pct(_ratio(net_income, revenue))),
    }

    if sheet is None:
        period["balance_sheet"] = unavailable(f"no balance sheet dated {fiscal}")
    else:
        debt = _num(sheet.get("shortLongTermDebtTotal"))
        if debt is None:
            parts = [_num(sheet.get("shortTermDebt")), _num(sheet.get("longTermDebt"))]
            debt = sum(p for p in parts if p is not None) if any(p is not None for p in parts) else None
        equity = _num(sheet.get("totalShareholderEquity"))
        capital_employed = None
        assets, current_liabilities = _num(sheet.get("totalAssets")), _num(sheet.get("totalCurrentLiabilities"))
        if assets is not None and current_liabilities is not None:
            capital_employed = assets - current_liabilities

        period["balance_sheet"] = {
            "total_debt": _or_unavailable(debt),
            "shareholder_equity": _or_unavailable(equity),
            "debt_to_equity": _or_unavailable(r(_ratio(debt, equity), 2)),
        }
        # ROCE from one quarter's EBIT would need annualising; only annual is reported.
        period["roce_pct"] = (
            _or_unavailable(pct(_ratio(ebit, capital_employed)))
            if annual
            else unavailable("reported on annual figures only")
        )

    if flows is None:
        period["free_cash_flow"] = unavailable(f"no cash flow statement dated {fiscal}")
    else:
        operating_cf = _num(flows.get("operatingCashflow"))
        capex = _num(flows.get("capitalExpenditures"))
        period["operating_cash_flow"] = _or_unavailable(operating_cf)
        period["capital_expenditure"] = _or_unavailable(capex)
        period["free_cash_flow"] = _or_unavailable(
            operating_cf - abs(capex) if operating_cf is not None and capex is not None else None
        )

    return period


def build_fundamentals(
    symbol: str,
    overview: dict[str, Any],
    income: dict[str, Any] | None,
    balance: dict[str, Any] | None,
    cash: dict[str, Any] | None,
    now: datetime,
) -> dict[str, Any]:
    o = overview

    def field_(key: str, as_pct: bool = False) -> Any:
        value = _num(o.get(key))
        if value is None:
            return unavailable("not reported by the provider")
        return pct(value) if as_pct else value

    sources = [AlphaVantageProvider.source("OVERVIEW", symbol)]
    result: dict[str, Any] = {
        "symbol": symbol,
        "provider": AlphaVantageProvider.name,
        "retrieved_at": iso(now),
        "basis": (
            "As reported by Alpha Vantage. For US filers these are the consolidated "
            "statements from SEC filings; the provider does not label consolidated vs "
            "standalone explicitly."
        ),
        "profile": {
            "name": o.get("Name"),
            "exchange": o.get("Exchange"),
            "currency": o.get("Currency"),
            "country": o.get("Country"),
            "sector": o.get("Sector"),
            "industry": o.get("Industry"),
            "fiscal_year_end": o.get("FiscalYearEnd"),
            "latest_quarter": o.get("LatestQuarter"),
            "description": (o.get("Description") or "")[:600] or None,
        },
        "valuation_ttm": {
            "as_of": "provider's latest computation; ratios use the provider's price",
            "market_cap": field_("MarketCapitalization"),
            "pe_trailing": field_("TrailingPE"),
            "pe_forward": field_("ForwardPE"),
            "peg": field_("PEGRatio"),
            "price_to_book": field_("PriceToBookRatio"),
            "price_to_sales_ttm": field_("PriceToSalesRatioTTM"),
            "ev_to_ebitda": field_("EVToEBITDA"),
            "eps_diluted_ttm": field_("DilutedEPSTTM"),
            "dividend_yield_pct": field_("DividendYield", as_pct=True),
            "beta": field_("Beta"),
        },
        "profitability_ttm": {
            "revenue_ttm": field_("RevenueTTM"),
            "ebitda": field_("EBITDA"),
            "profit_margin_pct": field_("ProfitMargin", as_pct=True),
            "operating_margin_ttm_pct": field_("OperatingMarginTTM", as_pct=True),
            "return_on_equity_ttm_pct": field_("ReturnOnEquityTTM", as_pct=True),
            "return_on_assets_ttm_pct": field_("ReturnOnAssetsTTM", as_pct=True),
            "quarterly_revenue_growth_yoy_pct": field_("QuarterlyRevenueGrowthYOY", as_pct=True),
            "quarterly_earnings_growth_yoy_pct": field_("QuarterlyEarningsGrowthYOY", as_pct=True),
        },
        "excluded": (
            "Analyst price targets and ratings are not included: the provider gives no "
            "analyst, date or valuation method for them."
        ),
    }

    if income is not None:
        sources += [
            AlphaVantageProvider.source(name, symbol)
            for name in ("INCOME_STATEMENT", "BALANCE_SHEET", "CASH_FLOW")
        ]
        balance = balance or {}
        cash = cash or {}
        result["latest_annual"] = statement_period(
            income.get("annualReports") or [],
            balance.get("annualReports") or [],
            cash.get("annualReports") or [],
            annual=True,
        )
        result["latest_quarter"] = statement_period(
            income.get("quarterlyReports") or [],
            balance.get("quarterlyReports") or [],
            cash.get("quarterlyReports") or [],
            annual=False,
        )

    result["sources"] = sources
    return result


class _TtlCache:
    def __init__(self) -> None:
        self._entries: dict[str, tuple[float, Any]] = {}

    def get(self, key: str, ttl_s: int) -> Any | None:
        entry = self._entries.get(key)
        if entry is None or time.monotonic() - entry[0] > ttl_s:
            return None
        return entry[1]

    def put(self, key: str, value: Any) -> None:
        self._entries[key] = (time.monotonic(), value)


_fundamentals_cache = _TtlCache()


async def fetch_fundamentals(
    symbol: str,
    provider: AlphaVantageProvider,
    settings: Settings,
    *,
    statements: bool = True,
    now: datetime | None = None,
) -> dict[str, Any]:
    av_symbol = alpha_vantage_symbol(symbol)
    key = f"{av_symbol}:{'full' if statements else 'overview'}"
    cached = _fundamentals_cache.get(key, settings.fundamentals_cache_ttl_s)
    if cached is not None:
        return {**cached, "cache": "served from a cache of the retrieval at retrieved_at"}

    timeout = settings.market_data_timeout_s
    overview = await provider.call("OVERVIEW", av_symbol, timeout)
    if not overview.get("Symbol"):
        raise MarketDataError(
            f"Alpha Vantage has no fundamentals for '{av_symbol}'. Its fundamentals cover "
            "mainly US-listed companies. Report these figures as UNAVAILABLE, or cite "
            "them from the company's official filings (exchange disclosures or investor "
            "relations), with the filing date."
        )

    income = balance = cash = None
    if statements:
        income = await provider.call("INCOME_STATEMENT", av_symbol, timeout)
        balance = await provider.call("BALANCE_SHEET", av_symbol, timeout)
        cash = await provider.call("CASH_FLOW", av_symbol, timeout)

    result = build_fundamentals(av_symbol, overview, income, balance, cash, now or utc_now())
    _fundamentals_cache.put(key, result)
    return result


# ===========================================================================
# Tools
# ===========================================================================

_SYMBOL_PROPERTIES: dict[str, Any] = {
    "symbol": {
        "type": "string",
        "description": "Exchange ticker, e.g. RELIANCE, INFY, AAPL. 'NSE:RELIANCE' and 'RELIANCE.NS' also work.",
    },
    "exchange": {
        "type": "string",
        "description": "NSE, BSE, NASDAQ, NYSE or US. Omit for US tickers or when the symbol has a suffix.",
    },
}


class _MarketTool(AgentTool):
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 30_000
    default_retry_policy = RetryPolicy(max_attempts=2, backoff_ms=1500)

    def __init__(
        self,
        prices: YahooChartProvider | None = None,
        fundamentals: AlphaVantageProvider | None = None,
    ) -> None:
        self._prices = prices or YahooChartProvider()
        self._fundamentals = fundamentals

    def _fundamentals_provider(self, settings: Settings) -> AlphaVantageProvider | None:
        if self._fundamentals is not None:
            return self._fundamentals
        if settings.alpha_vantage_api_key:
            return AlphaVantageProvider(settings.alpha_vantage_api_key)
        return None

    async def _history(self, input: dict[str, Any], period: str) -> tuple[PriceHistory, Settings]:
        settings = get_settings()
        symbol = resolve_symbol(input.get("symbol", ""), input.get("exchange"))
        history = await self._prices.history(symbol, period, settings.market_data_timeout_s)
        return history, settings


class StockQuoteTool(_MarketTool):
    name = "get_stock_quote"
    description = (
        "Latest traded price for a stock, with previous close, change, day range, volume, "
        "52-week range, the market timestamp and a staleness flag. Delayed, not real-time."
    )
    input_schema = {"type": "object", "properties": _SYMBOL_PROPERTIES, "required": ["symbol"]}

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        history, settings = await self._history(input, "5d")
        return build_quote(history, utc_now(), settings.market_data_stale_after_s)


class HistoricalPricesTool(_MarketTool):
    name = "get_historical_prices"
    description = (
        "Daily OHLCV candles for a stock over a period, with a summary (range, return, "
        "average volume). Returns the most recent `max_rows` candles."
    )
    input_schema = {
        "type": "object",
        "properties": {
            **_SYMBOL_PROPERTIES,
            "period": {"type": "string", "enum": list(_PERIODS), "description": "Defaults to 6mo."},
            "max_rows": {
                "type": "integer",
                "description": "Candles to return, newest last. Defaults to 30, at most 260.",
            },
        },
        "required": ["symbol"],
    }

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        period = input.get("period") or "6mo"
        if period not in _PERIODS:
            raise MarketDataError(f"`period` must be one of {', '.join(_PERIODS)}.")
        max_rows = input.get("max_rows") or 30
        if not isinstance(max_rows, int) or max_rows < 1:
            raise MarketDataError("`max_rows` must be a positive integer.")
        max_rows = min(max_rows, 260)

        history, settings = await self._history(input, period)
        candles = history.candles
        if not candles:
            raise MarketDataError(f"The provider returned no daily candles for '{history.symbol}'.")

        now = utc_now()
        info, warnings = freshness(history, now, settings.market_data_stale_after_s)
        closes = [c.close for c in candles]
        volumes = [c.volume for c in candles if c.volume is not None]

        return {
            **_envelope(history, YahooChartProvider.name, now),
            "period": period,
            "interval": "1d",
            "sessions": len(candles),
            "first_date": candles[0].day.isoformat(),
            "last_date": candles[-1].day.isoformat(),
            "period_high": r(max(c.high if c.high is not None else c.close for c in candles)),
            "period_low": r(min(c.low if c.low is not None else c.close for c in candles)),
            "period_return_pct": pct(closes[-1] / closes[0] - 1) if closes[0] else UNAVAILABLE,
            "average_volume": round(sum(volumes) / len(volumes)) if volumes else UNAVAILABLE,
            "stale": info["stale"],
            "warnings": warnings + corporate_action_warnings(history) + coverage_warnings(history, period),
            "columns": ["date", "open", "high", "low", "close", "adj_close", "volume"],
            "candles": [
                [c.day.isoformat(), r(c.open), r(c.high), r(c.low), r(c.close), r(c.adj_close), c.volume]
                for c in candles[-max_rows:]
            ],
        }


class TechnicalIndicatorsTool(_MarketTool):
    name = "get_technical_indicators"
    description = (
        "Computes RSI(14), MACD(12,26,9), SMA 20/50/200, EMA 20, volume averages, historical "
        "volatility, period returns and support/resistance estimates from two years of daily "
        "closes. Use these values; never calculate or estimate indicators yourself."
    )
    input_schema = {"type": "object", "properties": _SYMBOL_PROPERTIES, "required": ["symbol"]}

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        history, settings = await self._history(input, INDICATOR_PERIOD)
        if not history.candles:
            raise MarketDataError(f"The provider returned no daily candles for '{history.symbol}'.")

        now = utc_now()
        info, warnings = freshness(history, now, settings.market_data_stale_after_s)
        warnings += corporate_action_warnings(history) + coverage_warnings(history, INDICATOR_PERIOD)
        if len(history.candles) < MIN_RECOMMENDED_OBSERVATIONS:
            warnings.append(
                f"Only {len(history.candles)} daily closes were available; indicators "
                "needing more history are UNAVAILABLE and the rest are less reliable."
            )

        return {
            **_envelope(history, YahooChartProvider.name, now),
            **compute_indicators(history),
            "stale": info["stale"],
            "warnings": warnings,
        }


class CompanyFundamentalsTool(_MarketTool):
    name = "get_company_fundamentals"
    description = (
        "Company profile, valuation (P/E, P/B, EV/EBITDA), profitability (margins, ROE), and "
        "the latest annual and quarterly statements (revenue, EBITDA, net income, growth, "
        "debt-to-equity, ROCE, free cash flow), each labelled with its fiscal period. "
        "Coverage is mainly US-listed companies."
    )
    input_schema = {"type": "object", "properties": _SYMBOL_PROPERTIES, "required": ["symbol"]}
    default_timeout_ms = 90_000
    # Retrying spends the free tier's small daily quota; a timeout is reported instead.
    default_retry_policy = RetryPolicy(max_attempts=1)

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        settings = get_settings()
        symbol = resolve_symbol(input.get("symbol", ""), input.get("exchange"))
        provider = self._fundamentals_provider(settings)
        if provider is None:
            raise MarketDataError(
                "No fundamentals provider is configured (ALPHA_VANTAGE_API_KEY is not set). "
                "Report fundamentals as UNAVAILABLE, or cite figures from the company's "
                "official filings found with web_search/url_fetch, with the filing date."
            )
        return await fetch_fundamentals(symbol, provider, settings)


class CompareStocksTool(_MarketTool):
    name = "compare_stocks"
    description = (
        "Compares 2-5 stocks on the same metrics computed the same way: price, returns, RSI, "
        "volatility, moving-average position and, when a fundamentals provider is configured, "
        "P/E, P/B, ROE and margins. Per-stock failures are reported, not hidden."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "symbols": {
                "type": "array",
                "items": {"type": "string"},
                "description": "2 to 5 tickers, e.g. ['TCS', 'INFY', 'HCLTECH'].",
            },
            "exchange": _SYMBOL_PROPERTIES["exchange"],
        },
        "required": ["symbols"],
    }
    default_timeout_ms = 90_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        raw = input.get("symbols")
        if not isinstance(raw, list) or not 2 <= len(raw) <= 5:
            raise MarketDataError("`symbols` must be a list of 2 to 5 tickers.")

        exchange = input.get("exchange")
        symbols = [resolve_symbol(str(s), exchange) for s in raw]
        settings = get_settings()
        fundamentals = self._fundamentals_provider(settings)
        now = utc_now()

        async def one(symbol: str) -> dict[str, Any]:
            try:
                history = await self._prices.history(symbol, INDICATOR_PERIOD, settings.market_data_timeout_s)
                technical = compute_indicators(history)
                quote = build_quote(history, now, settings.market_data_stale_after_s)
            except (MarketDataError, TransientMarketDataError) as error:
                return {"symbol": symbol, "error": str(error)}

            row: dict[str, Any] = {
                "symbol": history.symbol,
                "name": history.name,
                "currency": history.currency,
                "price": quote["price"],
                "previous_close": quote["previous_close"],
                "change_pct": quote["change_pct"],
                "volume": quote["volume"],
                "fifty_two_week_high": quote["fifty_two_week_high"],
                "fifty_two_week_low": quote["fifty_two_week_low"],
                "market_time": quote["market_time"],
                "stale": quote["stale"],
                "returns_pct": technical["returns_pct"],
                "rsi_14": technical["rsi_14"],
                "price_vs_sma_50": technical["price_vs_sma_50"],
                "price_vs_sma_200": technical["price_vs_sma_200"],
                "historical_volatility_1y_annualised_pct": technical[
                    "historical_volatility_1y_annualised_pct"
                ],
            }

            if fundamentals is None:
                row["fundamentals"] = unavailable("ALPHA_VANTAGE_API_KEY is not set")
            else:
                try:
                    data = await fetch_fundamentals(symbol, fundamentals, settings, statements=False)
                    row["fundamentals"] = {
                        "pe_trailing": data["valuation_ttm"]["pe_trailing"],
                        "price_to_book": data["valuation_ttm"]["price_to_book"],
                        "return_on_equity_ttm_pct": data["profitability_ttm"]["return_on_equity_ttm_pct"],
                        "profit_margin_pct": data["profitability_ttm"]["profit_margin_pct"],
                        "operating_margin_ttm_pct": data["profitability_ttm"]["operating_margin_ttm_pct"],
                        "source": data["sources"][0],
                    }
                except (MarketDataError, TransientMarketDataError) as error:
                    row["fundamentals"] = unavailable(str(error))

            return row

        rows = await asyncio.gather(*(one(symbol) for symbol in symbols))

        return {
            # Computed here so a comparison sentence never rests on the model
            # comparing numbers itself.
            "rankings": rank(rows),
            "provider": YahooChartProvider.name,
            "fundamentals_provider": AlphaVantageProvider.name if fundamentals else None,
            "retrieved_at": iso(now),
            "data_delay": YAHOO_DELAY_NOTE,
            "methodology": "Every row uses the same 2-year daily history and the same indicator definitions.",
            "currencies_differ": len({row.get("currency") for row in rows if "error" not in row}) > 1,
            "stocks": rows,
        }


def rank(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Symbols ordered best-first per metric, skipping rows without the value.

    "Best" is the highest value for returns, and the lowest for volatility.
    """
    def numeric(row: dict[str, Any], path: tuple[str, ...]) -> float | None:
        value: Any = row
        for key in path:
            value = value.get(key) if isinstance(value, dict) else None
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None

    metrics = {
        "return_1m_pct": (("returns_pct", "1m"), True),
        "return_3m_pct": (("returns_pct", "3m"), True),
        "return_6m_pct": (("returns_pct", "6m"), True),
        "return_1y_pct": (("returns_pct", "1y"), True),
        "volatility_1y_lowest_first": (("historical_volatility_1y_annualised_pct",), False),
    }

    rankings: dict[str, Any] = {}
    for name, (path, highest_first) in metrics.items():
        scored = [(numeric(row, path), row["symbol"]) for row in rows if "error" not in row]
        scored = [(value, symbol) for value, symbol in scored if value is not None]
        scored.sort(key=lambda item: item[0], reverse=highest_first)
        rankings[name] = [{"symbol": symbol, "value": value} for value, symbol in scored]
    return rankings


def build_market_data_tools(settings: Settings | None = None) -> list[AgentTool]:
    settings = settings or get_settings()
    if not settings.market_data_enabled:
        return []
    return [
        StockQuoteTool(),
        HistoricalPricesTool(),
        TechnicalIndicatorsTool(),
        CompanyFundamentalsTool(),
        CompareStocksTool(),
    ]
