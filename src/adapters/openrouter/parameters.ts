/**
 * OpenRouter parameter schema (Story 2.2, AD-10) — the SINGLE validation
 * authority for OpenRouter models, exported from the adapter and reached
 * through the `ProviderModule` registry value. Catalog rows never validate.
 *
 * Conservative by necessity (documented To-verify): the models API's
 * `supported_parameters`/`default_parameters` are chat-oriented (verified
 * 2026-10-03) and do NOT enumerate the /images parameter surface — so the
 * schema pins only the safe common core: ratio options + output count.
 * It must be verified against live /images behavior before Story 2.3 prices
 * per-output counts.
 */
import type { ParameterSchema } from "../../ports/catalog.port";

/**
 * Conservative image schema, shared by every OpenRouter model id (known and
 * unknown alike — no video-capable model exists in the API today, verified;
 * a future video schema would be a per-family extension of this table).
 */
const CONSERVATIVE_IMAGE_SCHEMA: ParameterSchema = {
  fields: [
    {
      id: "ratio",
      label: "Ratio",
      kind: "select",
      options: ["1:1", "4:3", "3:4", "16:9", "9:16"],
      default: "1:1",
    },
    {
      id: "output_count",
      label: "Nombre d'images",
      kind: "number",
      min: 1,
      max: 4,
      default: 1,
    },
  ],
};

export function getOpenRouterParameterSchema(_providerModelId: string): ParameterSchema | null {
  return CONSERVATIVE_IMAGE_SCHEMA;
}
