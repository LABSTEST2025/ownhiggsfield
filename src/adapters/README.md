# src/adapters

Implementations of the ports in `src/ports/`. Adapters may import core types
and ports, plus the concrete technology they wrap (drizzle, Neon/Scaleway
clients, provider SDKs). Route handlers, components and the worker must go
through core — never import from here directly (lint-enforced).
