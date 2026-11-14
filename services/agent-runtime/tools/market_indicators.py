"""Deterministic technical indicators.

Pure functions over price series, so every number the stock tools report is
reproducible from the candles they fetched - the model never computes or
estimates an indicator itself.

Every function returns None when there is not enough data for the standard
definition. Callers turn that into an explicit UNAVAILABLE rather than a guess.

Definitions (the conventional ones; stated so a reader can check them):

- SMA(n): arithmetic mean of the last n closes.
- EMA(n): seeded with the SMA of the first n closes, then
  EMA_t = close_t * k + EMA_{t-1} * (1 - k), k = 2 / (n + 1).
- RSI(n): Wilder's RSI. The first average gain/loss is the simple mean of the
  first n changes; after that avg_t = (avg_{t-1} * (n - 1) + x_t) / n.
  RSI = 100 - 100 / (1 + avg_gain / avg_loss).
- MACD(fast, slow, signal): EMA(fast) - EMA(slow); the signal line is the EMA
  (signal) of the MACD line; histogram = MACD - signal.
- Historical volatility: sample standard deviation of daily log returns,
  annualised by sqrt(252).
- Support/resistance: swing lows/highs (a bar lower/higher than the `window`
  bars either side), merged when within `tolerance` of each other. These are
  estimates of where price has turned before, not predictions.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

TRADING_DAYS_PER_YEAR = 252


def sma(values: Sequence[float], period: int) -> float | None:
    if period < 1 or len(values) < period:
        return None
    return sum(values[-period:]) / period


def ema_series(values: Sequence[float], period: int) -> list[float]:
    """EMA for every point from index period-1 onward. Empty if too short."""
    if period < 1 or len(values) < period:
        return []

    k = 2 / (period + 1)
    current = sum(values[:period]) / period
    series = [current]

    for value in values[period:]:
        current = value * k + current * (1 - k)
        series.append(current)

    return series


def ema(values: Sequence[float], period: int) -> float | None:
    series = ema_series(values, period)
    return series[-1] if series else None


def rsi(values: Sequence[float], period: int = 14) -> float | None:
    """Wilder's RSI. Needs at least period + 1 closes."""
    if period < 1 or len(values) < period + 1:
        return None

    changes = [b - a for a, b in zip(values, values[1:])]
    gains = [max(change, 0.0) for change in changes]
    losses = [max(-change, 0.0) for change in changes]

    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period

    for gain, loss in zip(gains[period:], losses[period:]):
        avg_gain = (avg_gain * (period - 1) + gain) / period
        avg_loss = (avg_loss * (period - 1) + loss) / period

    if avg_loss == 0:
        # No losses at all: 100, unless there was no movement either.
        return 50.0 if avg_gain == 0 else 100.0

    return 100 - 100 / (1 + avg_gain / avg_loss)


@dataclass(frozen=True)
class Macd:
    macd: float
    signal: float
    histogram: float


def macd(
    values: Sequence[float], fast: int = 12, slow: int = 26, signal: int = 9
) -> Macd | None:
    """Needs slow + signal - 1 closes: the slow EMA's first value, then enough
    MACD points to seed the signal EMA."""
    if not 0 < fast < slow or signal < 1:
        return None

    fast_series = ema_series(values, fast)
    slow_series = ema_series(values, slow)
    if not slow_series:
        return None

    # Align: slow_series[i] is at index slow-1+i; fast_series[j] at fast-1+j.
    offset = slow - fast
    line = [f - s for f, s in zip(fast_series[offset:], slow_series)]

    signal_series = ema_series(line, signal)
    if not signal_series:
        return None

    return Macd(
        macd=line[-1],
        signal=signal_series[-1],
        histogram=line[-1] - signal_series[-1],
    )


def average(values: Sequence[float], period: int) -> float | None:
    """Plain mean of the last `period` values - used for volume."""
    return sma(values, period)


def historical_volatility(values: Sequence[float], period: int) -> float | None:
    """Annualised volatility of the last `period` daily log returns, as a fraction.

    Needs period + 1 closes, all positive, and period >= 2 for a sample stdev.
    """
    if period < 2 or len(values) < period + 1:
        return None

    window = values[-(period + 1):]
    if any(value <= 0 for value in window):
        return None

    returns = [math.log(b / a) for a, b in zip(window, window[1:])]
    mean = sum(returns) / len(returns)
    variance = sum((r - mean) ** 2 for r in returns) / (len(returns) - 1)

    return math.sqrt(variance) * math.sqrt(TRADING_DAYS_PER_YEAR)


def period_return(values: Sequence[float], sessions: int) -> float | None:
    """Fractional change over the last `sessions` sessions."""
    if sessions < 1 or len(values) < sessions + 1 or values[-(sessions + 1)] == 0:
        return None
    return values[-1] / values[-(sessions + 1)] - 1


@dataclass(frozen=True)
class Level:
    price: float
    touches: int


def _merge(levels: list[float], tolerance: float) -> list[Level]:
    """Merge levels within `tolerance` (fractional) of a cluster's running mean."""
    clusters: list[list[float]] = []

    for level in sorted(levels):
        if clusters:
            mean = sum(clusters[-1]) / len(clusters[-1])
            if abs(level - mean) <= mean * tolerance:
                clusters[-1].append(level)
                continue
        clusters.append([level])

    return [Level(price=sum(c) / len(c), touches=len(c)) for c in clusters]


def support_resistance(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    *,
    lookback: int = 120,
    window: int = 5,
    tolerance: float = 0.015,
    count: int = 3,
) -> tuple[list[Level], list[Level]] | None:
    """(supports below the last close, nearest first; resistances above it).

    Needs at least 2 * window + 1 bars. A swing at the very edge of the data
    cannot be confirmed, so the last `window` bars never form a level.
    """
    n = min(len(highs), len(lows), len(closes))
    if n < 2 * window + 1:
        return None

    start = max(0, n - lookback)
    highs, lows = highs[start:n], lows[start:n]
    last_close = closes[n - 1]

    swing_highs: list[float] = []
    swing_lows: list[float] = []

    for i in range(window, len(highs) - window):
        neighbourhood = slice(i - window, i + window + 1)
        if highs[i] == max(highs[neighbourhood]):
            swing_highs.append(highs[i])
        if lows[i] == min(lows[neighbourhood]):
            swing_lows.append(lows[i])

    levels = _merge(swing_highs + swing_lows, tolerance)

    supports = sorted(
        (level for level in levels if level.price < last_close),
        key=lambda level: last_close - level.price,
    )[:count]
    resistances = sorted(
        (level for level in levels if level.price > last_close),
        key=lambda level: level.price - last_close,
    )[:count]

    return supports, resistances
