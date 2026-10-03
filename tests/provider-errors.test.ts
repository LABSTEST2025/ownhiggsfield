/**
 * Story 1.3 — ProviderError taxonomy (core/errors): French plain-language
 * table, factory defaults, bounded provider messages (raw bodies never
 * propagate), not-implemented stubs.
 */
import { describe, expect, it } from "vitest";

import {
  boundProviderMessage,
  notImplemented,
  PLAIN_LANGUAGE_ERRORS,
  ProviderError,
  providerError,
} from "../src/core/errors";

describe("provider error taxonomy (Story 1.3)", () => {
  it("every code carries its French plain-language message", () => {
    expect(PLAIN_LANGUAGE_ERRORS.key_invalid).toBe("La clé a été refusée par le fournisseur.");
    expect(PLAIN_LANGUAGE_ERRORS.provider_error).toBe(
      "Le fournisseur est momentanément indisponible.",
    );
    expect(PLAIN_LANGUAGE_ERRORS.network_error).toContain("Connexion au fournisseur impossible");
    expect(PLAIN_LANGUAGE_ERRORS.not_implemented).toContain("prochaine version");
  });

  it("providerError fills plainMessage from the table and default retryability", () => {
    const invalid = providerError({ code: "key_invalid", provider: "openrouter" });
    expect(invalid.plainMessage).toBe(PLAIN_LANGUAGE_ERRORS.key_invalid);
    expect(invalid.retryable).toBe(false);
    expect(invalid.providerClaimsBilled).toBe(false);

    const outage = providerError({ code: "provider_error", provider: "wavespeed" });
    expect(outage.retryable).toBe(true);
  });

  it("a raw provider body never lands in providerMessage (bounded or none)", () => {
    const rawBody = JSON.stringify({ error: { message: "x".repeat(500) } });
    const bounded = boundProviderMessage(rawBody);
    expect(bounded).not.toBeNull();
    expect(bounded!.length).toBeLessThanOrEqual(201);
    expect(boundProviderMessage("   ")).toBeNull();
    expect(boundProviderMessage(null)).toBeNull();
  });

  it("notImplemented stubs are ProviderErrors with the not_implemented code", () => {
    const error = notImplemented("openrouter", "submit");
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("not_implemented");
    expect(error.plainMessage).toBe(PLAIN_LANGUAGE_ERRORS.not_implemented);
  });

  it("error messages are French copy, not provider internals", () => {
    const error = new ProviderError({
      code: "key_invalid",
      provider: "wavespeed",
      providerMessage: "Invalid key (fixture)",
    });
    expect(error.message).toBe("La clé a été refusée par le fournisseur.");
    expect(error.providerMessage).toBe("Invalid key (fixture)");
  });
});
