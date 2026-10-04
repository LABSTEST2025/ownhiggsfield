/**
 * UUIDv7 generator for better-auth record ids (Story 1.2) — re-exports the
 * core implementation (src/core/shared/uuid.ts, Story 2.5): the algorithm is
 * pure, adapter-free code that core itself needs for generation ids. Adapters
 * depend on core, never the reverse.
 */
export { uuidv7 } from "../../core/shared/uuid";
