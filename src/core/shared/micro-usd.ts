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
 * Format for display — UI edge only, French formatting, USD currency.
 * Product copy is French and every number is rendered in a monospace face.
 */
export function formatUsd(micros: MicroUsdInt, locale: string = "fr-FR"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(
    microsToUsd(micros),
  );
}
