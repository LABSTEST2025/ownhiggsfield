import { afterEach, describe, expect, it, vi } from "vitest";
import { optionalEnv, requireEnv } from "../src/core/shared/env";

/** I/O matrix row 1: missing env vars fail loudly, pointing at .env.example. */
describe("requireEnv", () => {
  const ORIGINAL = process.env.NOVA_TEST_VAR;

  afterEach(() => {
    if (ORIGINAL === undefined) {
      delete process.env.NOVA_TEST_VAR;
    } else {
      process.env.NOVA_TEST_VAR = ORIGINAL;
    }
  });

  it("throws with a .env.example pointer when the variable is missing", () => {
    delete process.env.NOVA_TEST_VAR;
    expect(() => requireEnv("NOVA_TEST_VAR")).toThrow(/env\.example/);
  });

  it("throws with a .env.example pointer when the variable is blank", () => {
    process.env.NOVA_TEST_VAR = "   ";
    expect(() => requireEnv("NOVA_TEST_VAR")).toThrow(/env\.example/);
  });

  it("returns the trimmed value when set", () => {
    process.env.NOVA_TEST_VAR = "  postgres://localhost:5432/db  ";
    expect(requireEnv("NOVA_TEST_VAR")).toBe("postgres://localhost:5432/db");
  });
});

/** Story 1.2: optional opt-in gates (NOVA_OPERATOR_EMAIL hard gate). */
describe("optionalEnv", () => {
  const ORIGINAL = process.env.NOVA_TEST_VAR;

  afterEach(() => {
    if (ORIGINAL === undefined) {
      delete process.env.NOVA_TEST_VAR;
    } else {
      process.env.NOVA_TEST_VAR = ORIGINAL;
    }
  });

  it("reads as unset when the variable is missing", () => {
    delete process.env.NOVA_TEST_VAR;
    expect(optionalEnv("NOVA_TEST_VAR")).toBeUndefined();
  });

  it("reads as unset when the variable is blank (bootstrap-friendly dev)", () => {
    process.env.NOVA_TEST_VAR = "   ";
    expect(optionalEnv("NOVA_TEST_VAR")).toBeUndefined();
  });

  it("returns the trimmed value when set", () => {
    process.env.NOVA_TEST_VAR = "  operator@example.fr  ";
    expect(optionalEnv("NOVA_TEST_VAR")).toBe("operator@example.fr");
  });
});
