"""Technical indicators against hand-worked values.

Each expected number below is derived by hand from the definition in
tools/market_indicators.py, not by running the implementation.
"""

from __future__ import annotations

import math

import pytest

from tools import market_indicators as ind


# --- SMA / EMA ---------------------------------------------------------------


def test_sma_is_the_mean_of_the_last_n():
    assert ind.sma(list(range(1, 21)), 20) == 10.5
    assert ind.sma([1, 2, 3, 4, 5], 2) == 4.5


def test_sma_needs_n_values():
    assert ind.sma([1, 2, 3], 4) is None
    assert ind.sma([], 1) is None


def test_ema_is_seeded_with_the_sma():
    # seed SMA(1,2,3) = 2; k = 0.5 -> 4*.5 + 2*.5 = 3 -> 5*.5 + 3*.5 = 4
    assert ind.ema([1, 2, 3, 4, 5], 3) == 4
    assert ind.ema_series([1, 2, 3, 4, 5], 3) == [2, 3, 4]


def test_ema_of_a_constant_is_the_constant():
    assert ind.ema([7.0] * 40, 20) == pytest.approx(7.0)


def test_ema_needs_n_values():
    assert ind.ema([1, 2], 3) is None


# --- RSI ---------------------------------------------------------------------


def test_rsi_hand_worked_wilder():
    # changes +1, -1, +2, +1; period 3
    # first avg gain (1+0+2)/3 = 1, loss (0+1+0)/3 = 1/3
    # then gain (1*2 + 1)/3 = 1, loss (1/3*2 + 0)/3 = 2/9 -> RS 4.5
    assert ind.rsi([10, 11, 10, 12, 13], 3) == pytest.approx(100 - 100 / 5.5)


def test_rsi_extremes():
    assert ind.rsi([float(i) for i in range(30)], 14) == 100.0
    assert ind.rsi([float(30 - i) for i in range(30)], 14) == 0.0
    assert ind.rsi([5.0] * 30, 14) == 50.0


def test_rsi_balanced_moves_are_fifty():
    closes = [10.0 + (i % 2) for i in range(29)]  # +1, -1, +1 ...
    # Odd number of changes after the seed tilts it slightly; the 14-change
    # seed alone is 7 up / 7 down.
    assert ind.rsi(closes[:15], 14) == pytest.approx(50.0)


def test_rsi_needs_period_plus_one_closes():
    assert ind.rsi([1.0] * 14, 14) is None
    assert ind.rsi([1.0] * 15, 14) is not None


# --- MACD --------------------------------------------------------------------


def test_macd_hand_worked():
    # fast 2, slow 3, signal 2 over 1, 2, 4, 8, 16, 32
    # EMA2: 1.5, 3.16667, 6.38889, 12.79630, 25.59877
    # EMA3: 2.33333, 5.16667, 10.58333, 21.29167
    # line: 0.83333, 1.22222, 2.21296, 4.30710
    # signal EMA2 of line: 1.02778, 1.81790, 3.47737
    result = ind.macd([1, 2, 4, 8, 16, 32], fast=2, slow=3, signal=2)
    assert result is not None
    assert result.macd == pytest.approx(4.30710, abs=1e-4)
    assert result.signal == pytest.approx(3.47737, abs=1e-4)
    assert result.histogram == pytest.approx(0.82973, abs=1e-4)


def test_macd_of_a_constant_is_zero():
    result = ind.macd([100.0] * 60)
    assert result is not None
    assert result.macd == pytest.approx(0)
    assert result.signal == pytest.approx(0)
    assert result.histogram == pytest.approx(0)


def test_macd_needs_slow_plus_signal_minus_one():
    assert ind.macd([1.0] * 33) is None  # 26 + 9 - 1 = 34
    assert ind.macd([1.0] * 34) is not None


def test_macd_rejects_inverted_periods():
    assert ind.macd([1.0] * 100, fast=26, slow=12) is None


# --- volume, volatility, returns ----------------------------------------------


def test_volume_average():
    assert ind.average([100, 200, 300, 400], 2) == 350


def test_volatility_of_steady_growth_is_zero():
    closes = [100 * 1.01**i for i in range(30)]
    assert ind.historical_volatility(closes, 20) == pytest.approx(0, abs=1e-12)


def test_volatility_hand_worked():
    # returns +a, -a: mean 0, sample variance 2a^2 / 1 -> stdev a*sqrt(2)
    a = math.log(1.01)
    closes = [100.0, 101.0, 100.0]
    expected = a * math.sqrt(2) * math.sqrt(252)
    assert ind.historical_volatility(closes, 2) == pytest.approx(expected)


def test_volatility_refuses_non_positive_prices_and_short_series():
    assert ind.historical_volatility([100.0, 0.0, 100.0], 2) is None
    assert ind.historical_volatility([100.0, 101.0], 2) is None
    assert ind.historical_volatility([100.0, 101.0, 102.0], 1) is None


def test_period_return():
    assert ind.period_return([100.0, 110.0, 121.0], 2) == pytest.approx(0.21)
    assert ind.period_return([100.0], 1) is None


# --- support / resistance ------------------------------------------------------


def _zigzag(cycles: int) -> list[float]:
    one = [100.0, 102.0, 104.0, 106.0, 108.0, 110.0, 108.0, 106.0, 104.0, 102.0]
    return one * cycles + [100.0, 102.0, 104.0, 105.0]


def test_support_and_resistance_find_the_turning_points():
    prices = _zigzag(5)
    result = ind.support_resistance(prices, prices, prices)
    assert result is not None
    supports, resistances = result

    assert supports[0].price == pytest.approx(100.0)
    assert supports[0].touches >= 4
    assert resistances[0].price == pytest.approx(110.0)
    assert resistances[0].touches >= 4


def test_nearby_levels_are_merged():
    levels = ind._merge([100.0, 100.5, 101.0, 120.0], 0.015)
    assert [level.touches for level in levels] == [3, 1]
    assert levels[0].price == pytest.approx(100.5)


def test_support_resistance_needs_enough_bars():
    assert ind.support_resistance([1.0] * 10, [1.0] * 10, [1.0] * 10) is None
