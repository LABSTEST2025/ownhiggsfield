/**
 * Worker entry — buildable target from Story 1.1.
 *
 * The worker is the ONLY process that will ever hold plaintext provider keys
 * (decryption at provider-call time, Story 1.3+). It starts pg-boss jobs from
 * Story 1.4 onward; until then it boots, logs readiness, and exits clean on
 * SIGTERM so systemd restart semantics can be verified.
 */
import { createLogger } from "../core/observability/logger";

const log = createLogger({ service: "nova-worker" });

let keepAlive: NodeJS.Timeout | undefined;

function main(): void {
  log.info("nova-worker started — no jobs registered yet (Story 1.4)");
  // No pg-boss jobs yet — keep the event loop alive so the systemd unit stays
  // running and the SIGTERM path below stays reachable.
  keepAlive = setInterval(() => {}, 2 ** 30);
}

process.on("SIGTERM", () => {
  log.info("nova-worker received SIGTERM, shutting down");
  if (keepAlive) clearInterval(keepAlive);
  process.exit(0);
});

main();
