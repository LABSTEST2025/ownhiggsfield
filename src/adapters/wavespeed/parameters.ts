/**
 * WaveSpeedAI parameter schema (Story 2.2, AD-10) — the SINGLE validation
 * authority for WaveSpeed models, exported from the adapter and reached
 * through the `ProviderModule` registry value. Catalog rows never validate.
 *
 * P0 image families: ratio enum + output count. WaveSpeedAI serves image
 * generation only at P0 (video is re-homed to OpenRouter) — no duration
 * field. Unknown model ids get the conservative default image schema. The
 * per-family/pricing shapes are To-verify on first live sync (addendum);
 * this schema starts conservative on purpose.
 */
import type { ParameterSchema } from "../../ports/catalog.port";

/**
 * Conservative image schema: closed ratio enum (incl. 21:9, the value the UX
 * register uses as its « not accepted by this model » example) + output count.
 */
const CONSERVATIVE_IMAGE_SCHEMA: ParameterSchema = {
  fields: [
    {
      id: "ratio",
      label: "Ratio",
      kind: "select",
      options: ["1:1", "4:3", "3:4", "16:9", "9:16", "21:9"],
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

export function getWaveSpeedParameterSchema(_providerModelId: string): ParameterSchema | null {
  return CONSERVATIVE_IMAGE_SCHEMA;
}
