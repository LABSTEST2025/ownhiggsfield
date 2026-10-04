/**
 * UUIDv7 generator (locked convention: "UUID v7 as text" — drizzle/README.md).
 *
 * Core-minted ids (Story 2.5): the generation id is created in core before the
 * launch transaction so the reference uploads can use the bucket-key layout
 * `references/{userId}/{generationId}/{slot}.{ext}` — the row and its object
 * keys share one identity. The Story 1.2 adapter module
 * (src/adapters/auth/uuid-v7.ts) re-exports THIS implementation: adapters
 * depend on core, never the reverse.
 *
 * RFC 9562 layout: 48-bit big-endian Unix-millisecond timestamp, version 7,
 * RFC-4122 variant.
 */
export function uuidv7(now: () => number = Date.now): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Date.now() fits in 48 bits (until year 10889) — keep the invariant even
  // against exotic injected clocks (bitwise ops would truncate to 32 bits).
  const timestamp = now() % 2 ** 48;
  bytes[0] = Number((timestamp / 2 ** 40) & 0xff);
  bytes[1] = Number((timestamp / 2 ** 32) & 0xff);
  bytes[2] = Number((timestamp / 2 ** 24) & 0xff);
  bytes[3] = Number((timestamp / 2 ** 16) & 0xff);
  bytes[4] = Number((timestamp / 2 ** 8) & 0xff);
  bytes[5] = Number(timestamp & 0xff);
  // version 7 in the high nibble of byte 6; variant 10xx in byte 8.
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0"));
  return (
    `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-` +
    `${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`
  );
}
