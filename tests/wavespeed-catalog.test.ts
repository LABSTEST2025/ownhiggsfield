/**
 * Story 2.2 — WaveSpeedAI catalog contract test (fixture-driven): Bearer
 * REQUIRED (keyless call verified 401 → classified, key-null contract misuse),
 * envelope-first parse (`code` 200), price converted to MicroUsdInt EXACTLY
 * ONCE, verbatim rawPricing retained, unknown-shape tolerance, classified
 * failures. The endpoint/entry shapes are ASSUMED (To-verify on first live
 * sync) — the fixture pins the adapter's contract.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "../src/core/errors";
import type { CatalogSource } from "../src/ports/catalog.port";

// Key literal is concatenated so the source never matches the CI key-shaped grep.
const WAVESPEED_KEY = "ws" + "x".repeat(30);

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

const { fetchCatalog, catalogSource } = await import("../src/adapters/wavespeed/catalog");
const { getWaveSpeedParameterSchema } = await import("../src/adapters/wavespeed/parameters");

describe("wavespeed catalog fetch (Story 2.2)", () => {
  it("rejects a keyless call up front (the endpoint answers 401 keyless — verified)", async () => {
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "models-200.json")));
    await expect(fetchCatalog(null)).rejects.toMatchObject({ code: "key_invalid" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the Bearer key and maps the fixture: prices once, rawPricing verbatim, bad rows skipped", async () => {
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "models-200.json")));
    const source: CatalogSource = catalogSource;
    const snapshot = await source.fetchCatalog(WAVESPEED_KEY);

    expect(snapshot.provider).toBe("wavespeed");
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.headers).toEqual({ Authorization: `Bearer ${WAVESPEED_KEY}`, "Content-Type": "application/json" });

    expect(snapshot.models.map((m) => m.providerModelId)).toEqual([
      "wavespeed-ai/z-image/turbo",
      "wavespeed-ai/qwen-image/text-to-image",
    ]);
    expect(snapshot.models.every((m) => m.modality === "image")).toBe(true);
    // Story 5.1 shape compliance: single endpoint covers the image modality,
    // and no per-model parameter surface exists on /api/v3/models (null).
    expect(snapshot.modalities).toEqual(["image"]);
    expect(snapshot.models.every((m) => m.parameterSurface === null)).toBe(true);

    const zImage = snapshot.models[0]!;
    expect(zImage.label).toBe("Z-Image Turbo (fixture)");
    // pricing.price 0.02 USD → 20,000 micros, converted exactly once.
    expect(zImage.priceMicroUsd).toBe(20_000);
    expect(zImage.rawPricing).toEqual({ price: 0.02, currency: "USD" });

    // No pricing payload → no price, raw null — never a silent zero.
    const qwen = snapshot.models[1]!;
    expect(qwen.priceMicroUsd).toBeNull();
    expect(qwen.rawPricing).toBeNull();
  });

  it("tolerates a bare numeric price field and maps modality by exact match", async () => {
    stubFetch(200, JSON.stringify({
      code: 200,
      message: "OK",
      data: [
        { id: "wavespeed-ai/flat-price-fixture", price: 0.5 },
        { id: "wavespeed-ai/video-fixture", modality: "video" },
        { id: "wavespeed-ai/image-to-video-fixture", modality: "image-to-video" },
      ],
    }));
    const snapshot = await fetchCatalog(WAVESPEED_KEY);
    expect(snapshot.models[0]!.priceMicroUsd).toBe(500_000);
    expect(snapshot.models[0]!.rawPricing).toBeNull();
    expect(snapshot.models[1]!.modality).toBe("video");
    expect(snapshot.models[1]!.priceMicroUsd).toBeNull();
    // Exact match, not a substring sniff: "image-to-video" is NOT video.
    expect(snapshot.models[2]!.modality).toBe("image");
  });

  it("a non-USD currency is NOT converted as USD — price null, raw retained", async () => {
    stubFetch(200, JSON.stringify({
      code: 200,
      message: "OK",
      data: [{ id: "wavespeed-ai/eur-fixture", pricing: { price: 0.02, currency: "EUR" } }],
    }));
    const snapshot = await fetchCatalog(WAVESPEED_KEY);
    expect(snapshot.models[0]!.priceMicroUsd).toBeNull();
    expect(snapshot.models[0]!.rawPricing).toEqual({ price: 0.02, currency: "EUR" });
  });

  it("an overflowing price degrades to null instead of aborting the fetch", async () => {
    stubFetch(200, JSON.stringify({
      code: 200,
      message: "OK",
      data: [{ id: "wavespeed-ai/huge-price-fixture", price: 1e308 }],
    }));
    const snapshot = await fetchCatalog(WAVESPEED_KEY);
    expect(snapshot.models[0]!.priceMicroUsd).toBeNull();
  });

  it("a malformed-but-200 envelope (missing/non-array data) is a contract break", async () => {
    stubFetch(200, JSON.stringify({ code: 200, message: "OK" }));
    await expect(fetchCatalog(WAVESPEED_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });

    stubFetch(200, JSON.stringify({ code: 200, message: "OK", data: "not-an-array (fixture)" }));
    await expect(fetchCatalog(WAVESPEED_KEY)).rejects.toMatchObject({ code: "provider_error" });
  });

  it("classifies failures — envelope-first: non-OK in-body code, HTTP errors, network — catalog-safe", async () => {
    stubFetch(200, JSON.stringify({ code: 429, message: "Rate limited (fixture)" }));
    const error = (await fetchCatalog(WAVESPEED_KEY).catch((e) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);

    stubFetch(401, JSON.stringify({ code: 401, message: "unauthorized (fixture)" }));
    await expect(fetchCatalog(WAVESPEED_KEY)).rejects.toMatchObject({ code: "key_invalid" });

    stubFetch(500, "upstream down (fixture)");
    await expect(fetchCatalog(WAVESPEED_KEY)).rejects.toMatchObject({ code: "provider_error" });

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(fetchCatalog(WAVESPEED_KEY)).rejects.toMatchObject({ code: "network_error" });
  });
});

describe("wavespeed parameter schema (AD-10 authority, P0 image families)", () => {
  it("exports a closed image schema (ratio enum incl. 21:9 + output count) for any model id", () => {
    const schema = getWaveSpeedParameterSchema("wavespeed-ai/z-image/turbo");
    expect(schema).not.toBeNull();
    expect(schema!.fields).toEqual([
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
    ]);
  });

  it("unknown ids get the same conservative default image schema", () => {
    expect(getWaveSpeedParameterSchema("wavespeed-ai/unknown-fixture")).toEqual(
      getWaveSpeedParameterSchema("wavespeed-ai/z-image/turbo"),
    );
  });
});
