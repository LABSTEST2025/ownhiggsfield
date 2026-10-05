/**
 * Stories 2.2 + 5.1 — OpenRouter catalog contract tests (fixture-driven):
 * two discovery endpoints (GET /api/v1/images/models — PUBLIC, fetched
 * keyless ALWAYS even when a key is available, NFR-2; GET /api/v1/videos/
 * models — Bearer exactly when a key was resolved), per-endpoint failure
 * isolation (NFR-1: a failing endpoint just leaves its modality uncovered —
 * the other modality still syncs; BOTH failing throws classified),
 * image-wins dedupe, verbatim `parameterSurface` (whole entry payload),
 * pricing converted to MicroUsdInt EXACTLY ONCE, rawPricing retained,
 * unknown-shape tolerance, missing-`data` contract break.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "../src/core/errors";
import type { CatalogSource } from "../src/ports/catalog.port";

// Key literal is concatenated so the source never matches the CI key-shaped grep.
const OR_KEY = "sk" + "-or-v1-" + "f".repeat(24);

const IMAGES_URL = "https://openrouter.ai/api/v1/images/models";
const VIDEOS_URL = "https://openrouter.ai/api/v1/videos/models";

function fixture(name: string): Promise<string> {
  return readFile(join(process.cwd(), "fixtures", name), "utf8");
}

const afterFetches: (() => void)[] = [];

type Route = { url: string; status: number; body: string };

/** Route-based fetch stub: each discovery URL answers with its own scripted
 *  response; an unrouted URL is a 500 (never silently reused across endpoints). */
function stubRoutes(routes: Route[]) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes.find((candidate) => candidate.url === url);
    if (!route) return new Response(JSON.stringify({ error: { message: "unrouted url (fixture)" } }), { status: 500 });
    return new Response(route.body, { status: route.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  afterFetches.push(() => {
    vi.unstubAllGlobals();
  });
  return fetchMock;
}

/** The fetchMock call whose URL contains `part`, with its RequestInit. */
function callOf(fetchMock: ReturnType<typeof vi.fn>, part: string): { url: string; init?: RequestInit } {
  const call = fetchMock.mock.calls.find(([input]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    return url.includes(part);
  });
  if (!call) throw new Error(`no fetch call for ${part} (fixture)`);
  const url = typeof call[0] === "string" ? call[0] : call[0] instanceof URL ? call[0].toString() : (call[0] as Request).url;
  return { url, init: call[1] as RequestInit | undefined };
}

/** Both discovery endpoints 200 with the committed fixtures. */
async function stubDefaultRoutes(): Promise<ReturnType<typeof stubRoutes>> {
  return stubRoutes([
    { url: IMAGES_URL, status: 200, body: await fixture(join("openrouter", "images-models-200.json")) },
    { url: VIDEOS_URL, status: 200, body: await fixture(join("openrouter", "videos-models-200.json")) },
  ]);
}

afterEach(() => {
  while (afterFetches.length) afterFetches.pop()!();
});

const { fetchCatalog, catalogSource } = await import("../src/adapters/openrouter/catalog");
const { getOpenRouterParameterSchema } = await import("../src/adapters/openrouter/parameters");

describe("openrouter catalog fetch (Stories 2.2 + 5.1)", () => {
  it("hits the two discovery endpoints with the NFR-2 key rules: images keyless ALWAYS, videos Bearer iff a key was resolved", async () => {
    const fetchMock = await stubDefaultRoutes();

    // With a key: images still keyless (pinned — NFR-2), videos Bearer.
    await fetchCatalog(OR_KEY);
    const imagesCall = callOf(fetchMock, "images/models");
    expect(imagesCall.init?.headers).toBeUndefined();
    expect(JSON.stringify(imagesCall.init ?? {})).not.toContain("Authorization");
    const videosCall = callOf(fetchMock, "videos/models");
    expect(videosCall.init?.headers).toEqual({ Authorization: `Bearer ${OR_KEY}` });

    // Without a key: keyless everywhere (no Authorization on videos either).
    const fetchMock2 = await stubDefaultRoutes();
    await fetchCatalog(null);
    const videosCall2 = callOf(fetchMock2, "videos/models");
    expect(videosCall2.init?.headers).toBeUndefined();
    expect(JSON.stringify(videosCall2.init ?? {})).not.toContain("Authorization");
  });

  it("catalogSource exposes the same fetch (CatalogSource shape)", () => {
    const source: CatalogSource = catalogSource;
    expect(source.fetchCatalog).toBe(fetchCatalog);
  });

  it("maps BOTH endpoints: image models with prices once + rawPricing + verbatim surface; video models with null price", async () => {
    const imagesBody = await fixture(join("openrouter", "images-models-200.json"));
    const videosBody = await fixture(join("openrouter", "videos-models-200.json"));
    stubRoutes([
      { url: IMAGES_URL, status: 200, body: imagesBody },
      { url: VIDEOS_URL, status: 200, body: videosBody },
    ]);
    const images = JSON.parse(imagesBody) as { data: { id: string; pricing?: unknown; supported_parameters?: unknown }[] };
    const videos = JSON.parse(videosBody) as { data: { id: string; pricing?: unknown }[] };

    const snapshot = await fetchCatalog(null);
    expect(snapshot.provider).toBe("openrouter");
    expect(snapshot.modalities).toEqual(["image", "video"]);
    expect(snapshot.fetchedAt).toBeInstanceOf(Date);

    expect(snapshot.models.map((m) => m.providerModelId)).toEqual([
      "openrouter/z-image-fixture",
      "openrouter/pixflow-fixture",
      "openrouter/veo-fixture",
    ]);
    expect(snapshot.models.filter((m) => m.modality === "image").map((m) => m.providerModelId)).toEqual([
      "openrouter/z-image-fixture",
      "openrouter/pixflow-fixture",
    ]);
    expect(snapshot.models.filter((m) => m.modality === "video").map((m) => m.providerModelId)).toEqual([
      "openrouter/veo-fixture",
    ]);

    const zImage = snapshot.models.find((m) => m.providerModelId === "openrouter/z-image-fixture")!;
    expect(zImage.label).toBe("Z-Image Fixture");
    // pricing.image "0.01" (string decimal) → 10,000 micros, converted once.
    expect(zImage.priceMicroUsd).toBe(10_000);
    expect(zImage.rawPricing).toEqual(images.data[0]!.pricing);
    // VERBATIM surface: the whole per-model entry payload, uninterpreted.
    expect(zImage.parameterSurface).toEqual(images.data[0]!);
    expect(zImage.parameterSurface).not.toBeNull();

    // No `pricing.image` field → no price, raw payload still retained.
    const pixflow = snapshot.models.find((m) => m.providerModelId === "openrouter/pixflow-fixture")!;
    expect(pixflow.priceMicroUsd).toBeNull();
    expect(pixflow.rawPricing).toEqual(images.data[1]!.pricing);
    expect(pixflow.parameterSurface).toEqual(images.data[1]!);

    // Video rows: no price (Story 5.4 owns video pricing), raw + surface verbatim.
    const veo = snapshot.models.find((m) => m.providerModelId === "openrouter/veo-fixture")!;
    expect(veo.label).toBe("Veo Fixture");
    expect(veo.priceMicroUsd).toBeNull();
    expect(veo.rawPricing).toEqual(videos.data[0]!.pricing);
    expect(veo.parameterSurface).toEqual(videos.data[0]!);
    expect((veo.parameterSurface as { supported_durations?: unknown }).supported_durations).toEqual([5, 8]);
  });

  it("image wins on a duplicate id across the two endpoints — one row per (provider, providerModelId), image surface kept", async () => {
    const imageEntry = { id: "openrouter/both-fixture", name: "Both Fixture", architecture: { output_modalities: ["image"] }, pricing: { image: "0.02" }, supported_parameters: { n: { type: "integer", minimum: 1, maximum: 1, default: 1 } } };
    const videoEntry = { id: "openrouter/both-fixture", name: "Both Fixture", architecture: { output_modalities: ["video"] }, supported_durations: [5, 8] };
    stubRoutes([
      { url: IMAGES_URL, status: 200, body: JSON.stringify({ data: [imageEntry] }) },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [videoEntry] }) },
    ]);
    const snapshot = await fetchCatalog(OR_KEY);
    expect(snapshot.models).toHaveLength(1);
    expect(snapshot.models[0]!.modality).toBe("image");
    expect(snapshot.models[0]!.parameterSurface).toEqual(imageEntry); // image wins
    expect(JSON.stringify(snapshot.models)).not.toContain("supported_durations");
    expect(snapshot.modalities).toEqual(["image", "video"]);
  });

  it("image wins over video for a multi-modality entry; video-only entries on the IMAGES endpoint are skipped (videos endpoint is the sole video authority)", async () => {
    stubRoutes([
      {
        url: IMAGES_URL,
        status: 200,
        body: JSON.stringify({
          data: [
            { id: "openrouter/multi-fixture", name: "Multi Fixture", architecture: { output_modalities: ["image", "video"] }, pricing: { image: "0.5" } },
            { id: "openrouter/video-only-fixture", name: "Video Only", architecture: { output_modalities: ["video"] }, pricing: { image: "0.5" } },
          ],
        }),
      },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [] }) },
    ]);
    const snapshot = await fetchCatalog(null);
    // Image wins — a multi-modality model must stay visible to the image list.
    expect(snapshot.models).toHaveLength(1);
    expect(snapshot.models[0]!.modality).toBe("image");
    expect(snapshot.models[0]!.priceMicroUsd).toBe(500_000);
    // A video-only entry on the images endpoint is NOT mapped: the videos
    // endpoint is the sole video authority, so an images-covered commit can
    // never upsert a video row outside the modality-scoped deactivation.
    expect(snapshot.models.some((m) => m.providerModelId === "openrouter/video-only-fixture")).toBe(false);
    // The empty-but-valid videos payload contributes nothing and is NOT covered.
    expect(snapshot.modalities).toEqual(["image"]);
  });

  it("per-endpoint isolation: a failing videos endpoint does not abort the sync — images synced, modalities ['image'] (NFR-1)", async () => {
    for (const videosFailure of [
      { status: 500, body: "upstream down (fixture)" },
      { status: 401, body: JSON.stringify({ error: { message: "No auth credentials found (fixture)" } }) },
      { status: 200, body: JSON.stringify({ unexpected: "shape (fixture)" }) },
      { status: 200, body: JSON.stringify({ data: "not-an-array (fixture)" }) },
    ]) {
      const fetchMock = stubRoutes([
        { url: IMAGES_URL, status: 200, body: await fixture(join("openrouter", "images-models-200.json")) },
        { url: VIDEOS_URL, status: videosFailure.status, body: videosFailure.body },
      ]);

      const snapshot = await fetchCatalog(OR_KEY);
      expect(snapshot.models.map((m) => m.modality)).toEqual(["image", "image"]);
      expect(snapshot.modalities).toEqual(["image"]); // videos NOT covered
      expect(snapshot.models.some((m) => m.modality === "video")).toBe(false);

      // The images endpoint WAS fetched keyless despite the key.
      expect(callOf(fetchMock, "images/models").init?.headers).toBeUndefined();
    }
  });

  it("per-endpoint isolation mirrored: a failing images endpoint leaves video models synced, modalities ['video']", async () => {
    stubRoutes([
      { url: IMAGES_URL, status: 503, body: "upstream down (fixture)" },
      { url: VIDEOS_URL, status: 200, body: await fixture(join("openrouter", "videos-models-200.json")) },
    ]);
    const snapshot = await fetchCatalog(null);
    expect(snapshot.models.map((m) => m.providerModelId)).toEqual(["openrouter/veo-fixture"]);
    expect(snapshot.models.every((m) => m.modality === "video")).toBe(true);
    expect(snapshot.modalities).toEqual(["video"]);
  });

  it("a failing endpoint keeps its modality uncovered when BOTH endpoints fail — classified throw (keep-previous contract)", async () => {
    stubRoutes([
      { url: IMAGES_URL, status: 503, body: "upstream down (fixture)" },
      { url: VIDEOS_URL, status: 500, body: "upstream down (fixture)" },
    ]);
    const error = (await fetchCatalog(null).catch((e) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);

    // Network failure on both endpoints → classified network_error (the
    // handler then keeps the whole previous catalog, synced_at not bumped).
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(fetchCatalog(null)).rejects.toMatchObject({ code: "network_error" });
  });

  it("an empty-but-valid payload on BOTH endpoints is not a failure — empty snapshot, zero coverage (handler keeps previous)", async () => {
    stubRoutes([
      { url: IMAGES_URL, status: 200, body: JSON.stringify({ data: [] }) },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [] }) },
    ]);
    const snapshot = await fetchCatalog(null);
    expect(snapshot.models).toEqual([]);
    expect(snapshot.modalities).toEqual([]);
  });

  it("tolerates unknown shapes: null/empty entries, id-less rows, scalar pricing retained (surface verbatim)", async () => {
    // An entry without output_modalities is not image-capable — filtered on
    // the images endpoint; a null or id-less entry is skipped, never fatal.
    stubRoutes([
      { url: IMAGES_URL, status: 200, body: JSON.stringify({ data: [null, {}, { id: "openrouter/no-modality-fixture" }] }) },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [] }) },
    ]);
    const snapshot = await fetchCatalog(null);
    expect(snapshot.models).toEqual([]);
    expect(snapshot.modalities).toEqual([]);

    stubRoutes([
      { url: IMAGES_URL, status: 200, body: JSON.stringify({ data: [null, {}, { architecture: { output_modalities: ["image"] } }, { id: "openrouter/ok-fixture", architecture: { output_modalities: ["image"] } }] }) },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [null, {}, "not-an-object (fixture)", { id: "openrouter/veo-tolerance-fixture", name: "Veo Tolerance" }] }) },
    ]);
    const snapshot2 = await fetchCatalog(null);
    expect(snapshot2.models.map((m) => m.providerModelId)).toEqual(["openrouter/ok-fixture", "openrouter/veo-tolerance-fixture"]);
    expect(snapshot2.modalities).toEqual(["image", "video"]); // both endpoints mapped ≥1 model

    // Scalar pricing payload: no price extracted, verbatim value retained.
    stubRoutes([
      { url: IMAGES_URL, status: 200, body: JSON.stringify({ data: [{ id: "openrouter/scalar-pricing-fixture", architecture: { output_modalities: ["image"] }, pricing: "0.01" }] }) },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [] }) },
    ]);
    const snapshot3 = await fetchCatalog(null);
    expect(snapshot3.models[0]!.priceMicroUsd).toBeNull();
    expect(snapshot3.models[0]!.rawPricing).toBe("0.01");
    expect(snapshot3.models[0]!.parameterSurface).toEqual({
      id: "openrouter/scalar-pricing-fixture",
      architecture: { output_modalities: ["image"] },
      pricing: "0.01",
    });
  });

  it("classifies an images-endpoint-only failure vocabulary — 401 keyless is a classified endpoint failure", async () => {
    stubRoutes([
      { url: IMAGES_URL, status: 401, body: JSON.stringify({ error: { message: "No auth credentials found (fixture)" } }) },
      { url: VIDEOS_URL, status: 200, body: JSON.stringify({ data: [] }) },
    ]);
    const error = (await fetchCatalog(null).catch((e) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("key_invalid");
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
