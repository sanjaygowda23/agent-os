# 0019 — Market data: Yahoo chart endpoint for prices, Alpha Vantage for fundamentals

- **Status:** Accepted
- **Date:** 2026-11-14
- **Step:** Tools (stock market analysis)

## Context

A Stock Market Analyst agent produced a report dated October 2023 with estimated ratios and an unsourced price target. Its run timeline showed three causes: the system prompt never stated the current date, so the model searched for "results October 2023"; it had no tool that returns prices or price history, so indicators could not be computed; and its only finance tool (Composio's) answered "disabled by the administrator" as a *successful* result.

The tools had to cover NSE, BSE and US listings, and the project has to stay runnable with no paid keys (Section 13).

What was checked, from this machine, on 2026-11-13:

| Endpoint | Result |
|---|---|
| Yahoo `v8/finance/chart` | No key. ~248 daily candles a year for `RELIANCE.NS`, `INFY.NS`, `AAPL`; clean 404 for an invalid symbol. `RELIANCE.BO` returned **1** candle for a year. |
| Yahoo `v10/finance/quoteSummary` | 401 — needs a cookie/crumb; not usable reliably |
| Alpha Vantage | Key required (free: 25 requests/day). Fundamentals cover mainly US filers; `RELIANCE.BSE` is not covered on the demo key. |

## Decision

`tools/market_data.py` adds five read-only tools: `get_stock_quote`, `get_historical_prices`, `get_technical_indicators`, `get_company_fundamentals`, `compare_stocks`.

- **Prices** come from Yahoo's chart endpoint. It is unofficial and delayed, and every result says so (`data_delay`, `is_real_time: false`).
- **Fundamentals** come from Alpha Vantage when `ALPHA_VANTAGE_API_KEY` is set, cached for 6 hours to protect the daily quota. Without a key the tool returns an error telling the model to report UNAVAILABLE or cite an official filing.
- **Indicators** are computed in `tools/market_indicators.py` — pure functions, hand-verified tests — never by the model.

The planner also now states the runtime clock in every agent's system prompt (`planner/prompt.py`), and the loop's last allowed iteration withholds tools so the model writes an answer instead of the run failing with none (`executor/loop.py`).

## Why

- A number the model reads from a tool result can be checked; a number it recalls cannot. Every result carries provider, source, `retrieved_at` and `market_time`, and anything missing is `UNAVAILABLE` with a reason.
- Statement figures are combined only when their fiscal dates match, and year-over-year growth only against a period 350–380 days earlier.
- Alpha Vantage's `AnalystTargetPrice` is deliberately dropped: it comes with no analyst, date or method.

## Consequences

- Yahoo's endpoint can change or start refusing requests without notice. Failures surface as explicit errors (`MarketDataError` permanent, `TransientMarketDataError` retried), never as values. It is also not licensed for redistribution — fine for personal research, not for a product. A licensed feed would replace `YahooChartProvider` behind the same tool interface.
- BSE history on Yahoo is thin; the tools warn when a period returns far fewer sessions than expected. Use NSE symbols for Indian stocks.
- Indian fundamentals have no free structured source here, so for NSE/BSE companies the agent falls back to `web_search` + `url_fetch` and must cite the document and date.
- After the close Yahoo leaves the latest candle empty while its quote fields carry the session; that one candle is completed from the quote fields, with a warning.
- The final-iteration change applies to every agent: a run that would have ended "Stopped after N iterations" now gets one tool-less turn to answer.
