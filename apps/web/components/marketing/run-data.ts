/**
 * Sample prices for the landing page's run, in USD per token. Kept out of the
 * client component so the server-rendered ledger can do arithmetic with them:
 * a value imported from a 'use client' module arrives as a reference, not a
 * number.
 */
export const PRICE_IN = 0.1 / 1_000_000;
export const PRICE_OUT = 0.4 / 1_000_000;
