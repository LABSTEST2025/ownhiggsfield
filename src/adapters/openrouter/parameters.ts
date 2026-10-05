/**
 * OpenRouter parameter schema (Story 2.2, AD-10) — the SINGLE validation
 * authority for OpenRouter models, exported from the adapter and reached
 * through the `ProviderModule` registry value. Catalog rows never validate.
 *
 * Field ids follow OpenRouter's documented /images contract (model llms.txt
 * + live GET /api/v1/images/models, 2026-10-04): `aspect_ratio` and `n` —
 * NOT the WaveSpeed-style `ratio`/`output_count` the first conservative draft
 * used; OpenRouter's Zod validation rejects unknown/renamed keys.
 *
 * Conservative by necessity (documented To-verify): the per-model surfaces
 * (`supported_parameters` from /images/models — exact enums, n bounds 1…10,
 * resolution tiers) vary by model and are NOT wired into the sync yet. The
 * schema pins only the safe common core: n=1 (accepted by EVERY image model;
 * single-image providers reject n > 1) and the five near-universal ratios.
 * Per-model discovery from /images/models is the follow-up that widens this.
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
      id: "aspect_ratio",
      label: "Format",
      kind: "select",
      options: ["1:1", "4:3", "3:4", "16:9", "9:16"],
      default: "1:1",
    },
    {
      id: "n",
      label: "Nombre d'images",
      kind: "number",
      min: 1,
      max: 1,
      default: 1,
    },
  ],
};

export function getOpenRouterParameterSchema(_providerModelId: string): ParameterSchema | null {
  return CONSERVATIVE_IMAGE_SCHEMA;
}
