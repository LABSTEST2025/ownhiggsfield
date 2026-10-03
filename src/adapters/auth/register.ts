/**
 * Side-effect module registering the session port implementation into the
 * core registry (Story 1.2). Imported once by src/app/layout.tsx — the second
 * scoped hexagonal-boundary exception, mirrored in eslint.config.mjs and
 * tests/architecture.test.ts — so every server render has the port
 * registered before any surface reads the session.
 */
import { registerAuthGateway } from "../../core/auth/registry";

import { createSessionReader } from "./session-reader";

registerAuthGateway(createSessionReader());
