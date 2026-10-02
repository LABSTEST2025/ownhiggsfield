# src/ports

Interfaces the core needs from the outside world (persistence, storage,
providers, clock, …). Ports **define** interfaces; adapters in `src/adapters/`
**implement** them. Core imports ports only — never adapters directly.
