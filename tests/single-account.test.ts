import { describe, expect, it } from "vitest";

import { canCreateUser } from "../src/core/auth/single-account";

/**
 * Story 1.2 single-account policy (AD-8): exactly one operator account in v1.
 * Pure rule wired into better-auth's user.create.before hook — unit-tested
 * here without better-auth.
 */
describe("single-account policy (canCreateUser)", () => {
  it("allows the first bootstrap sign-in when no operator email is pinned", () => {
    expect(canCreateUser(0, "dev@example.fr", undefined)).toBe(true);
  });

  it("rejects any creation once a user exists", () => {
    expect(canCreateUser(1, "other@example.fr", undefined)).toBe(false);
    expect(canCreateUser(2, "dev@example.fr", undefined)).toBe(false);
  });

  it("rejects a first sign-in whose email does not match the pinned operator", () => {
    expect(canCreateUser(0, "intruder@example.fr", "operator@example.fr")).toBe(false);
  });

  it("allows the first sign-in when the email matches the pinned operator", () => {
    expect(canCreateUser(0, "operator@example.fr", "operator@example.fr")).toBe(true);
  });

  it("compares emails case-insensitively and ignores surrounding whitespace", () => {
    expect(canCreateUser(0, "  Operator@Example.FR ", " operator@example.fr ")).toBe(true);
  });

  it("treats a blank NOVA_OPERATOR_EMAIL as unset (bootstrap-friendly dev)", () => {
    expect(canCreateUser(0, "dev@example.fr", "")).toBe(true);
    expect(canCreateUser(0, "dev@example.fr", "   ")).toBe(true);
  });
});
