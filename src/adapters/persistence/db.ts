/**
 * Drizzle node-postgres client singleton (Story 1.2, AD-8 persistence).
 *
 * Module-scope: one pool per process. The web process and the worker each get
 * their own instance. Fails loudly (requireEnv) when DATABASE_URL is unset —
 * see .env.example. Neon EU connection uses `sslmode=require`, which
 * `pg` honours directly from the connection string (AD-7).
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { createLogger } from "../../core/observability/logger";
import { requireEnv } from "../../core/shared/env";

import * as schema from "./schema";

const logger = createLogger({ service: "nova-web", bindings: { domain: "persistence" } });

// connectionTimeoutMillis: a DB outage must fail new checkouts loudly after
// 5 s instead of queueing them forever (requireEnv's loud-fail posture).
const pool = new Pool({
  connectionString: requireEnv("DATABASE_URL"),
  connectionTimeoutMillis: 5000,
});

// An idle-client failure (e.g. a Neon failover) would otherwise surface as an
// unhandled 'error' event on the Pool and crash the process (Review pass 1).
// The pool stays usable: the next checkout reconnects.
pool.on("error", (error) => {
  logger.error("Idle Postgres client error on the connection pool", { error });
});

export const db = drizzle(pool, { schema });

/**
 * Pool getter for the queue adapter (Story 1.3): pg-boss shares the same
 * Postgres; the cancel-in-flight path needs a raw query over the pg-boss job
 * table to find live jobs for a keyId. The worker must NOT import `db`
 * directly — it goes through the registered KeyStore and this pool getter via
 * the queue adapter.
 */
export function getPool(): Pool {
  return pool;
}
