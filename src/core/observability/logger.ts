/**
 * The single logger wrapper for the whole codebase.
 *
 * Rules (enforced by lint):
 *  - nothing under src/ may call console.* except this file;
 *  - everything logged passes through the redaction hook before being written;
 *  - child loggers carry persistent bindings (service, keyId, jobId… — never
 *    key material).
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LogMeta {
  [key: string]: unknown;
}

/** Transforms (usually: strips secrets from) a metadata object before it is written. */
export type LogRedactor = (meta: LogMeta) => LogMeta;

/** Keys that never belong in logs. Deliberately excludes keyId — jobs and access logs carry keyId, never key material. */
const REDACTED_KEYS = new Set([
  "apikey",
  "api_key",
  "key",
  "keymaterial",
  "key_material",
  "plaintext",
  "plaintextkey",
  "plaintext_key",
  "masterkey",
  "master_key",
  "token",
  "password",
  "secret",
  "authorization",
  "cookie",
  "setcookie",
]);

/** Values that look like provider API keys, wherever they appear.
 *  Mirrors the key-shaped-string pattern in .github/workflows/ci.yml — keep
 *  the two in sync (CI catches committed keys; this redacts logged ones).
 */
const KEY_SHAPED_VALUE =
  /(?:sk|pk|rk)[-_:](?:live|test|proj|org|ant|or)[-_]?[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|gh[p o]_[A-Za-z0-9]{30,}/g;

/** Record fields the logger owns — user meta/bindings must not clobber them. */
const RESERVED_KEYS = new Set(["ts", "level", "message", "service", "bindings"]);

/** Strip reserved structural fields from user-supplied meta and bindings. */
function stripReserved(meta: LogMeta): LogMeta {
  const out: LogMeta = {};
  for (const [k, v] of Object.entries(meta)) {
    if (!RESERVED_KEYS.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

/** JSON-safe representation of any logged value. */
type JsonSafe = string | number | boolean | null | JsonSafe[] | { [key: string]: JsonSafe };

export function createDefaultRedactor(
  extraKeys: readonly string[] = [],
): LogRedactor {
  const keys = new Set([...REDACTED_KEYS, ...extraKeys.map((k) => k.toLowerCase())]);
  const redactValue = (value: string): string =>
    value.replace(KEY_SHAPED_VALUE, "[redacted]");
  const walk = (node: unknown, parentKey?: string, seen?: WeakSet<object>): JsonSafe => {
    if (parentKey !== undefined && keys.has(parentKey.toLowerCase())) {
      return "[redacted]";
    }
    if (Array.isArray(node)) {
      if (seen?.has(node)) return "[circular]";
      const nextSeen = seen ?? new WeakSet<object>();
      nextSeen.add(node);
      return node.map((item) => walk(item, undefined, nextSeen));
    }
    if (node !== null && typeof node === "object") {
      if (seen?.has(node)) return "[circular]";
      const nextSeen = seen ?? new WeakSet<object>();
      nextSeen.add(node);
      if (node instanceof Error) {
        // A raw Error JSON-stringifies to {} — keep name/message/stack.
        return {
          name: node.name,
          message: redactValue(node.message),
          stack: node.stack ?? "",
        };
      }
      const out: { [key: string]: JsonSafe } = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = walk(v, k, nextSeen);
      }
      return out;
    }
    if (typeof node === "string") return redactValue(node);
    if (typeof node === "number" || typeof node === "boolean" || node === null) {
      return node;
    }
    // BigInt/symbol/function values have no JSON representation — stringify them
    // so a single odd value can never break (or silently change) a whole record.
    return redactValue(String(node));
  };
  return (meta: LogMeta) => walk(meta) as LogMeta;
}

export interface LoggerOptions {
  /** Service name written on every line (e.g. "nova-web", "nova-worker"). */
  service: string;
  /** Minimum level that is emitted. Default: "info". */
  level?: LogLevel;
  /** Redaction hook applied to metadata before writing. Default: createDefaultRedactor(). */
  redact?: LogRedactor;
  /** Bindings merged into every record of this logger (and its children). */
  bindings?: LogMeta;
}

export interface Logger {
  debug(message: string, meta?: LogMeta): void;
  info(message: string, meta?: LogMeta): void;
  warn(message: string, meta?: LogMeta): void;
  error(message: string, meta?: LogMeta): void;
  /** Child logger carrying additional persistent bindings. */
  child(bindings: LogMeta): Logger;
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = LEVELS[options.level ?? "info"];
  const redact = options.redact ?? createDefaultRedactor();
  // User-supplied bindings are redacted and stripped of reserved fields before
  // they become part of every record; `service` is the logger's own field.
  const baseBindings: LogMeta = {
    service: options.service,
    ...redact(stripReserved(options.bindings ?? {})),
  };

  function emit(level: LogLevel, message: string, meta?: LogMeta): void {
    if (LEVELS[level] < threshold) return;
    const safeMeta = meta ? stripReserved(redact(meta)) : {};
    const record = {
      ts: new Date().toISOString(),
      level,
      ...baseBindings,
      // The message passes through the redactor too: key material pasted into a
      // message must never reach a log line.
      message: redact({ text: message }).text,
      ...safeMeta,
    };
    let line: string;
    try {
      line = JSON.stringify(record);
    } catch {
      // A single unserializable value must never crash the caller.
      line = JSON.stringify({
        ts: record.ts,
        level,
        message: "unserializable log record dropped",
      });
    }
    // The only console.* calls in src/ — see eslint.config.mjs override.
    if (level === "error") {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  return {
    debug: (message, meta) => emit("debug", message, meta),
    info: (message, meta) => emit("info", message, meta),
    warn: (message, meta) => emit("warn", message, meta),
    error: (message, meta) => emit("error", message, meta),
    child: (bindings) =>
      createLogger({
        service: options.service,
        level: options.level,
        redact,
        bindings: { ...baseBindings, ...bindings },
      }),
  };
}
