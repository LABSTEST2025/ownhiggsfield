/**
 * core/keys — key lifecycle subdomain (Story 1.3). Every web mutation of an
 * API key goes through these functions; the KeyStore/JobsPort implementations
 * are registered by side-effect modules (src/adapters/persistence/register.ts).
 */
export {
  addKey,
  deleteKey,
  keySnapshot,
  listKeys,
  renameKey,
  validateKeyInput,
  validateKeyLabel,
  KeyAccessError,
  KeyValidationError,
  KEY_LABEL_MAX_LENGTH,
  KEY_MIN_LENGTH,
} from "./service";
export type { KeySnapshot } from "./service";
export { getKeyStore, registerKeyStore } from "./registry";
export {
  balanceSnapshot,
  keyMoneySnapshots,
  LOW_BALANCE_THRESHOLD_MICRO_USD,
} from "./balance";
export type {
  BalanceView,
  KeyMoneySnapshot,
  KeyMoneyView,
  UsageCountersView,
} from "./balance";
