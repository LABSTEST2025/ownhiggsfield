# src/worker

The pg-boss worker process — a separate systemd service (`nova-worker.service`,
separate user `nova-worker`) next to the Next.js web process.

- Built by `npm run build:worker` → `dist-worker/worker/index.js`.
- Only process allowed to decrypt provider keys (Stories 1.3/1.4).
- Imports core functions; lint forbids importing `src/adapters/` directly.
