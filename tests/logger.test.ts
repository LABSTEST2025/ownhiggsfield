import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger, createDefaultRedactor } from "../src/core/observability/logger";

// Fake provider keys are assembled at runtime from short literals so the
// source text never contains a key-shaped string (CI greps the repo).
const FAKE_OPENROUTER = "sk-or-v1-" + "0123456789abcdef".repeat(2);
const FAKE_ANTHROPIC = "sk-ant-" + "api03-abcdefghijklmnopqrst";
const FAKE_AWS = "AKIA" + "IOSFODNN7" + "EXAMPLE";
const FAKE_STRIPE = "sk_live_" + "abcdefghijklmnop";

/**
 * Redaction contract (locked convention: "the key never appears in logs").
 * console.* is stubbed so assertions read the exact JSON line emitted.
 */
function capture(): { lines: () => string[]; first: () => string } {
  const lines: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((l: string) => lines.push(l));
  const error = vi.spyOn(console, "error").mockImplementation((l: string) => lines.push(l));
  afterEach(() => {
    log.mockRestore();
    error.mockRestore();
  });
  return { lines: () => lines, first: () => { const l = lines[0]; if (l === undefined) throw new Error("no log line captured"); return l; } };
}

describe("logger redaction", () => {
  it("redacts secret-named keys in meta and in child bindings", () => {
    const cap = capture();
    const logger = createLogger({ service: "test" }).child({
      apiKey: FAKE_OPENROUTER,
    });
    logger.info("hello", { password: "hunter2", note: "fine" });
    const line = cap.first();
    expect(line).toContain('"note":"fine"');
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain(FAKE_OPENROUTER);
    expect(line).toContain("[redacted]");
  });

  it("redacts key-shaped string values wherever they appear (meta and message)", () => {
    const cap = capture();
    const logger = createLogger({ service: "test" });
    logger.info(`prompt used ${FAKE_ANTHROPIC} as key`, {
      raw: FAKE_AWS,
    });
    const line = cap.first();
    expect(line).not.toContain(FAKE_ANTHROPIC);
    expect(line).not.toContain(FAKE_AWS);
    expect(line).toContain("[redacted]");
  });

  it("protects reserved record fields from meta clobbering", () => {
    const cap = capture();
    const logger = createLogger({ service: "svc" });
    logger.info("msg", { level: "debug", ts: "fake", service: "evil", message: "evil" });
    const record = JSON.parse(cap.first()) as Record<string, unknown>;
    expect(record.level).toBe("info");
    expect(record.service).toBe("svc");
    expect(record.message).toBe("msg");
    expect(typeof record.ts).toBe("string");
  });

  it("serializes Error instances with name, message and stack", () => {
    const cap = capture();
    const logger = createLogger({ service: "test" });
    logger.info("failed", { err: new RangeError("boom") });
    const record = JSON.parse(cap.first()) as { err: { name: string; message: string } };
    expect(record.err.name).toBe("RangeError");
    expect(record.err.message).toBe("boom");
  });

  it("does not throw on unserializable (circular) meta", () => {
    const cap = capture();
    const logger = createLogger({ service: "test" });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => logger.info("odd", { circular })).not.toThrow();
    expect(cap.lines().length).toBeGreaterThan(0);
  });
});

describe("createDefaultRedactor", () => {
  it("redacts OpenRouter and Stripe-shaped values", () => {
    const redact = createDefaultRedactor();
    const out = redact({
      a: FAKE_OPENROUTER,
      b: FAKE_STRIPE,
    });
    expect(out.a).toBe("[redacted]");
    expect(out.b).toBe("[redacted]");
  });
});