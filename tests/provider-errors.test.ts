/**
 * Story 1.3 — ProviderError taxonomy (core/errors): French plain-language
 * table, factory defaults, bounded provider messages (raw bodies never
 * propagate), not-implemented stubs.
 */
import { describe, expect, it } from "vitest";

import {
  boundProviderMessage,
  isModerationProviderMessage,
  isTimeoutLikeError,
  MODERATION_MESSAGE_MARKERS,
  notImplemented,
  PLAIN_LANGUAGE_ERRORS,
  ProviderError,
  providerError,
} from "../src/core/errors";

describe("provider error taxonomy (Story 1.3)", () => {
  it("every code carries its French plain-language message", () => {
    expect(PLAIN_LANGUAGE_ERRORS.key_invalid).toBe("La clé a été révoquée.");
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
    expect(error.message).toBe("La clé a été révoquée.");
    expect(error.providerMessage).toBe("Invalid key (fixture)");
  });
});

describe("provider error taxonomy — Story 2.7 vocabulary (exact AC copy)", () => {
  it("the four AC causes carry their exact French copy", () => {
    expect(PLAIN_LANGUAGE_ERRORS.insufficient_balance).toBe("Solde de la clé insuffisant chez le fournisseur.");
    expect(PLAIN_LANGUAGE_ERRORS.key_invalid).toBe("La clé a été révoquée.");
    expect(PLAIN_LANGUAGE_ERRORS.content_refused).toBe("Le prompt a été refusé par le fournisseur (politique de contenu).");
    expect(PLAIN_LANGUAGE_ERRORS.timeout).toBe("Le fournisseur n'a pas répondu à temps (timeout).");
  });

  it("new codes default retryability: transient timeout retryable, money/refusal verdicts not", () => {
    expect(providerError({ code: "timeout", provider: "openrouter" }).retryable).toBe(true);
    expect(providerError({ code: "insufficient_balance", provider: "openrouter" }).retryable).toBe(false);
    expect(providerError({ code: "content_refused", provider: "wavespeed" }).retryable).toBe(false);
  });

  it("moderation markers match case-insensitively over the bounded message; a miss is a miss", () => {
    expect(isModerationProviderMessage("Input FLAGGED by our moderation system")).toBe(true);
    expect(isModerationProviderMessage("violates our content policy")).toBe(true);
    expect(isModerationProviderMessage("something else went wrong")).toBe(false);
    expect(isModerationProviderMessage(null)).toBe(false);
    expect(isModerationProviderMessage(undefined)).toBe(false);
    expect(MODERATION_MESSAGE_MARKERS.length).toBeGreaterThan(0);
  });

  it("timeout-like rejections (TimeoutError / AbortError) classify as timeout", () => {
    const timeout = Object.assign(new Error("aborted due to timeout"), { name: "TimeoutError" });
    const abort = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
    expect(isTimeoutLikeError(timeout)).toBe(true);
    expect(isTimeoutLikeError(abort)).toBe(true);
    expect(isTimeoutLikeError(new TypeError("fetch failed"))).toBe(false);
    expect(isTimeoutLikeError(null)).toBe(false);
  });
});
