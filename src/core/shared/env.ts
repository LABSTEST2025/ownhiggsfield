/**
 * Runtime configuration is environment-only (AD-7). Anything that reads
 * process.env outside here should go through these helpers so a missing
 * variable fails loudly and points at .env.example.
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(
      `Missing required environment variable "${name}". ` +
        `Copy .env.example to .env.local (dev) or the systemd EnvironmentFile (prod) and set it. ` +
        `See .env.example for the expected shape.`,
    );
  }
  // Trimmed: a whitespace-padded value (editor/EOF newline in an env file)
  // must never leak into connection strings.
  return value.trim();
}

/**
 * Optional counterpart to requireEnv for opt-in gates (Story 1.2: the
 * NOVA_OPERATOR_EMAIL hard gate). Empty/whitespace values read as unset,
 * with the same trimming contract as requireEnv.
 */
export function optionalEnv(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") return undefined;
  return value.trim();
}
