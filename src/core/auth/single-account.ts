/**
 * Single-account policy (Story 1.2, AD-8): exactly one operator account in v1 —
 * no registration of other users, no billing, no roles.
 *
 * Pure function so the `user.create.before` hook rule (wired in
 * src/adapters/auth/better-auth.ts) stays unit-testable without better-auth:
 * - the first account wins (bootstrap-friendly dev when NOVA_OPERATOR_EMAIL is
 *   unset);
 * - any creation attempt once a user exists is rejected — the hook refuses,
 *   it never silently rewrites data;
 * - with NOVA_OPERATOR_EMAIL set, the operator identity is pinned: creation is
 *   rejected unless the email matches (case-insensitive).
 */
export function canCreateUser(
  existingCount: number,
  email: string,
  operatorEmail: string | undefined,
): boolean {
  if (existingCount > 0) return false;
  if (operatorEmail !== undefined && operatorEmail.trim() !== "") {
    return email.trim().toLowerCase() === operatorEmail.trim().toLowerCase();
  }
  return true;
}
