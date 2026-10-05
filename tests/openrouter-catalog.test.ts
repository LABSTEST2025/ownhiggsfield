/**
 * Story 2.2 — OpenRouter catalog contract test (fixture-driven): keyless
 * public fetch (NO Authorization header), `architecture.output_modalities`
 * image filter, string-decimal pricing converted to MicroUsdInt EXACTLY ONCE,
 * verbatim rawPricing retained, unknown-shape tolerance, classified failures.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "../src/core/errors";
import type { CatalogSource } from "../src/ports/catalog.port";

function fixture(name: string): Promise<string> {
  return readFile(join(process.cwd(), "fixtures", name), "utf8");
}

const afterFetches: (() => void)[] = [];
function stubFetch(status: number, body: string) {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(body, { status }));
  vi.stubGlobal("fetch", fetchMock);
  afterFetches.push(() => {
    vi.unstubAllGlobals();
  });
  return fetchMock;
}

afterEach(() => {
  while (afterFetches.length) afterFetches.pop()!();
});

const { fetchCatalog, catalogSource } = await import("../src/adapters/openrouter/catalog");
const { getOpenRouterParameterSchema } = await import("../src/adapters/openrouter/parameters");

describe("openrouter catalog fetch (Story 2.2)", () => {
  it("fetches the public models endpoint with NO Authorization header (key ignored)", async () => {
    const fetchMock = stubFetch(200, await fixture(join("openrouter", "models-200.json")));
    const snapshot = await fetchCatalog(null);
    expect(snapshot.provider).toBe("openrouter");
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.headers).toBeUndefined();
    expect(JSON.stringify(init ?? {})).not.toContain("Authorization");
  });

  it("catalogSource exposes the same fetch (CatalogSource shape)", () => {
    const source: CatalogSource = catalogSource;
    expect(source.fetchCatalog).toBe(fetchCatalog);
  });

  it("keeps only image-capable models, with labels, prices once and rawPricing verbatim (fixture)", async () => {
    const body = await fixture(join("openrouter", "models-200.json"));
    stubFetch(200, body);
    const parsed = JSON.parse(body) as { data: { id: string; pricing?: unknown }[] };

    const snapshot = await fetchCatalog(null);
    expect(snapshot.models.map((m) => m.providerModelId)).toEqual(
      parsed.data.filter((m) => m.id.includes("z-image") || m.id.includes("pixflow")).map((m) => m.id),
    );
    expect(snapshot.models.every((m) => m.modality === "image")).toBe(true);

    const zImage = snapshot.models.find((m) => m.providerModelId === "openrouter/z-image-fixture");
    expect(zImage?.label).toBe("Z-Image Fixture");
    // pricing.image "0.01" (string decimal) → 10,000 micros, converted once.
    expect(zImage?.priceMicroUsd).toBe(10_000);
    expect(zImage?.rawPricing).toEqual(parsed.data[0]!.pricing);

    // No `pricing.image` field → no price, raw payload still retained.
    const pixflow = snapshot.models.find((m) => m.providerModelId === "openrouter/pixflow-fixture");
    expect(pixflow?.priceMicroUsd).toBeNull();
    expect(pixflow?.rawPricing).toEqual(parsed.data[1]!.pricing);
  });

  it("image wins over video for a multi-modality entry; video-only rows carry no price", async () => {
    stubFetch(200, JSON.stringify({
      data: [
        { id: "openrouter/multi-fixture", name: "Multi Fixture", architecture: { output_modalities: ["image", "video"] }, pricing: { image: "0.5" } },
        { id: "openrouter/video-only-fixture", name: "Video Only", architecture: { output_modalities: ["video"] }, pricing: { image: "0.5" } },
      ],
    }));
    const snapshot = await fetchCatalog(null);
    expect(snapshot.models).toHaveLength(2);
    // Image wins — a multi-modality model must stay visible to the image list.
    expect(snapshot.models[0]!.modality).toBe("image");
    expect(snapshot.models[0]!.priceMicroUsd).toBe(500_000);
    // No video pricing basis exists yet: video rows carry no price (raw retained).
    expect(snapshot.models[1]!.modality).toBe("video");
    expect(snapshot.models[1]!.priceMicroUsd).toBeNull();
    expect(snapshot.models[1]!.rawPricing).toEqual({ image: "0.5" });
  });

  it("a malformed-but-200 body (missing/non-array data) is a contract break, not an empty catalog", async () => {
    stubFetch(200, JSON.stringify({ unexpected: "shape (fixture)" }));
    await expect(fetchCatalog(null)).rejects.toMatchObject({ code: "provider_error", retryable: true });

    stubFetch(200, JSON.stringify({ data: "not-an-array (fixture)" }));
    await expect(fetchCatalog(null)).rejects.toMatchObject({ code: "provider_error" });
  });

  it("tolerates unknown shapes: null/empty entries, id-less rows, scalar pricing retained", async () => {
    // An entry without output_modalities is not image-capable — filtered; a
    // null or id-less entry is skipped, never fatal.
    stubFetch(200, JSON.stringify({ data: [null, {}, { id: "openrouter/no-modality-fixture" }] }));
    const snapshot = await fetchCatalog(null);
    expect(snapshot.models).toEqual([]);

    stubFetch(200, JSON.stringify({
      data: [null, {}, { architecture: { output_modalities: ["image"] } }, { id: "openrouter/ok-fixture", architecture: { output_modalities: ["image"] } }],
    }));
    const snapshot2 = await fetchCatalog(null);
    expect(snapshot2.models.map((m) => m.providerModelId)).toEqual(["openrouter/ok-fixture"]);

    // Scalar pricing payload: no price extracted, verbatim value retained.
    stubFetch(200, JSON.stringify({ data: [{ id: "openrouter/scalar-pricing-fixture", architecture: { output_modalities: ["image"] }, pricing: "0.01" }] }));
    const snapshot3 = await fetchCatalog(null);
    expect(snapshot3.models[0]!.priceMicroUsd).toBeNull();
    expect(snapshot3.models[0]!.rawPricing).toBe("0.01");
  });

  it("classifies failures — network_error, 5xx provider_error, 401 key_invalid — and never a raw body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(fetchCatalog(null)).rejects.toMatchObject({ code: "network_error" });

    stubFetch(503, "upstream down (fixture)");
    const error = (await fetchCatalog(null).catch((e) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);

    stubFetch(401, JSON.stringify({ error: { message: "No auth credentials found (fixture)" } }));
    await expect(fetchCatalog(null)).rejects.toMatchObject({ code: "key_invalid" });
  });
});

describe("openrouter parameter schema (AD-10 authority, conservative)", () => {
  it("exports a closed image schema (aspect_ratio select + n count, documented /images contract) for any model id", () => {
    const schema = getOpenRouterParameterSchema("openrouter/z-image-fixture");
    expect(schema).not.toBeNull();
    expect(schema!.fields).toEqual([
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
    ]);
  });

  it("unknown ids get the same conservative image schema (no video-capable model today)", () => {
    expect(getOpenRouterParameterSchema("openrouter/unknown-fixture")).not.toBeNull();
    expect(getOpenRouterParameterSchema("")).not.toBeNull();
  });
});
