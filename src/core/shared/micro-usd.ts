/**
 * MicroUsdInt — the branded money type used at every money boundary.
 *
 * Money is always an integer count of micro-USD (1 USD = 1_000_000 micros).
 * Conversion to a display string happens only at the UI edge, in French.
 */
declare const brand: unique symbol;

export type MicroUsdInt = number & { readonly [brand]: "MicroUsdInt" };

/** Wrap a raw integer micro-USD count. Throws on non-integers (floats are a money bug). */
export function microUsd(value: number): MicroUsdInt {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(
      `MicroUsdInt must be a non-negative integer (micro-USD), received: ${value}`,
    );
  }
  return value as MicroUsdInt;
}

/** Convert to plain USD at computation edges (never for display). */
export function microsToUsd(micros: MicroUsdInt): number {
  return micros / 1_000_000;
}

/**
 * Provider float (USD) → branded micro-USD at the adapter edge, exactly once
 * (AD-2): round half-even, the banker's rounding the conventions pin for money
 * boundaries — never Math.round (half-up) and never floats past this point.
 * Throws on negative amounts (a negative balance is an adapter bug, not money).
 */
export function microsFromUsd(amount: number): MicroUsdInt {
  if (!Number.isFinite(amount)) {
    throw new RangeError(`microsFromUsd expects a finite USD amount, received: ${amount}`);
  }
  const scaled = amount * 1_000_000;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  // Half-even: exactly .5 rounds to the even neighbour.
  const rounded = diff > 0.5 ? floor + 1 : diff < 0.5 ? floor : floor % 2 === 0 ? floor : floor + 1;
  return microUsd(rounded);
}

/**
 * Format for display — UI edge only, French formatting, USD currency with the
 * narrow symbol (« 12,40 $ » — the default currencyDisplay would print
 * « 12,40 $US », violating the Story 1.4 format example and the mockups).
 * Product copy is French and every number is rendered in a monospace face.
 */
export function formatUsd(micros: MicroUsdInt, locale: string = "fr-FR"): string {
  const usd = microsToUsd(micros);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    // Sub-cent precision up to milli-dollars (Story 2.3 golden estimate
    // label « Générer · 0,019 $ ») and whole amounts without a « ,00 »
    // tail (Story 2.3 golden shortfall « il manque 4 $ »); cent amounts
    // keep their two decimals (Story 1.4 golden « 12,40 $ »).
    minimumFractionDigits: Number.isInteger(usd) ? 0 : 2,
    maximumFractionDigits: 3,
  }).format(usd);
}
