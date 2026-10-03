/**
 * UUIDv7 generator for better-auth record ids (Story 1.2).
 *
 * The locked convention is "UUID v7 as text" (see schema header and
 * drizzle/README.md). The installed better-auth default `generateId` emits a
 * random 32-character string (verified in @better-auth/core/dist/utils/id.mjs),
 * so the auth instance configures `advanced.database.generateId` with this
 * function instead. RFC 9562 layout: 48-bit big-endian Unix-millisecond
 * timestamp, version 7, RFC-4122 variant.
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
