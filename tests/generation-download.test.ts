/**
 * Story 3.3 — the download filename composer and the core download read:
 * the pure `generationDownloadFilename` pins (diacritics, truncation,
 * fallback, seed segment ONLY when carried, multi-output suffix, extension
 * mapping, header-injection safety) and `downloadGenerationOutput`
 * eligibility/404 outcomes (absent, foreign, non-completed, bad index), the
 * mint payload carrying responseContentType + downloadFilename, and the
 * mint-failure outcome (GenerationDownloadMintError — never the URL logged).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GenerationRow } from "../src/core/jobs/generation";
import { microUsd } from "../src/core/shared/micro-usd";
import type { StoragePort } from "../src/ports/storage.port";

const warnMock = vi.hoisted(() => vi.fn());

vi.mock("../src/core/observability/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: warnMock,
    error: vi.fn(),
  }),
}));

const {
  generationDownloadFilename,
  downloadGenerationOutput,
  GenerationDownloadMintError,
  DOWNLOAD_MINT_FAILURE_MESSAGE,
  DOWNLOAD_FILENAME_PROMPT_CAP,
  extensionFor,
} = await import("../src/core/jobs/generation");

const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");

afterEach(() => {
  warnMock.mockReset();
});

/** One completed row (the AC example shape — Story 3.3 I/O matrix). */
function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: "user-1",
    provider: "wavespeed",
    providerModelId: "wavespeed/wan-2-2",
    modelLabel: "Wan 2.2",
    kind: "video",
    prompt: "Nuit Tokyo 9x16",
    params: { seed: "4821" },
    references: [],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "completed",
    billed: true,
    stale: false,
    favorite: false,
    projectId: null,
    costSource: "provider",
    estimatedCost: microUsd(19_000),
    pricedAt: new Date("2026-10-05T08:30:00Z").toISOString(),
    realCost: null,
    rawCostUsd: null,
    isByok: false,
    outputs: [{ key: "generations/user-1/gen-1/0.mp4", contentType: "video/mp4", bytes: 9 }],
    errorCode: null,
    errorMessage: null,
    createdAt: new Date("2026-10-05T08:30:00Z").toISOString(),
    startedAt: new Date("2026-10-05T08:30:00Z").toISOString(),
    completedAt: new Date("2026-10-05T08:31:00Z").toISOString(),
    updatedAt: new Date("2026-10-05T08:31:00Z").toISOString(),
    ...overrides,
  };
}

describe("generationDownloadFilename (the pure composer)", () => {
  it("composes the byte-exact AC example: prompt slug + model + date + seed + ext", () => {
    expect(
      generationDownloadFilename(
        "Nuit Tokyo 9x16",
        "wavespeed",
        "2026-10-05T08:30:00Z",
        "4821",
        "video/mp4",
        0,
        1,
      ),
    ).toBe("nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4");
  });

  it("strips diacritics via NFD and kebab-cases (meaningful-filename pin)", () => {
    expect(
      generationDownloadFilename(
        "Nuit Tokyo néon",
        "wavespeed",
        "2026-10-05T08:30:00Z",
        null,
        "image/png",
        0,
        1,
      ),
    ).toBe("nuit-tokyo-neon-wavespeed-2026-10-05.png");
  });

  it("caps the prompt segment at the named cap (~40 chars)", () => {
    const long = "un prompt particulièrement long qui dépasse largement la limite fixée";
    const filename = generationDownloadFilename(
      long,
      "wavespeed",
      "2026-10-05T08:30:00Z",
      null,
      "video/mp4",
      0,
      1,
    );
    const promptSegment = filename.split("-wavespeed-")[0]!;
    expect(promptSegment.length).toBeLessThanOrEqual(DOWNLOAD_FILENAME_PROMPT_CAP);
    // The cap never leaves a trailing dash behind.
    expect(promptSegment.endsWith("-")).toBe(false);
  });

  it("falls back to `generation` when the prompt slugifies to nothing", () => {
    expect(
      generationDownloadFilename("???", "wavespeed", "2026-10-05T08:30:00Z", null, "video/mp4", 0, 1),
    ).toBe("generation-wavespeed-2026-10-05.mp4");
  });

  it("carries the seed segment ONLY when the row carries one — never fabricated", () => {
    expect(
      generationDownloadFilename("Nuit Tokyo", "wavespeed", "2026-10-05T08:30:00Z", null, "video/mp4", 0, 1),
    ).toBe("nuit-tokyo-wavespeed-2026-10-05.mp4");
    // A numeric seed (generationSeedValue semantics) renders too.
    expect(
      generationDownloadFilename("Nuit Tokyo", "wavespeed", "2026-10-05T08:30:00Z", "42", "video/mp4", 0, 1),
    ).toBe("nuit-tokyo-wavespeed-2026-10-05-seed42.mp4");
  });

  it("suffices -N ONLY when the row carries several outputs; single stays exact", () => {
    for (const [index, suffix] of [
      [0, "-1"],
      [1, "-2"],
      [2, "-3"],
    ] as const) {
      expect(
        generationDownloadFilename(
          "Nuit Tokyo",
          "wavespeed",
          "2026-10-05T08:30:00Z",
          null,
          "video/mp4",
          index,
          3,
        ),
      ).toBe(`nuit-tokyo-wavespeed-2026-10-05${suffix}.mp4`);
    }
    expect(
      generationDownloadFilename("Nuit Tokyo", "wavespeed", "2026-10-05T08:30:00Z", null, "video/mp4", 0, 1),
    ).toBe("nuit-tokyo-wavespeed-2026-10-05.mp4");
  });

  it("maps the extension through extensionFor (the recorded contentType, fallback bin)", () => {
    expect(extensionFor("image/png")).toBe("png");
    expect(extensionFor("image/jpeg")).toBe("jpg");
    expect(extensionFor("image/webp")).toBe("webp");
    expect(extensionFor("image/gif")).toBe("gif");
    expect(extensionFor("video/mp4")).toBe("mp4");
    expect(extensionFor("video/webm")).toBe("webm");
    expect(extensionFor("application/octet-stream")).toBe("bin");
    expect(
      generationDownloadFilename("Nuit Tokyo", "wavespeed", "2026-10-05T08:30:00Z", null, "application/octet-stream", 0, 1),
    ).toBe("nuit-tokyo-wavespeed-2026-10-05.bin");
  });

  it("keeps the filename ASCII-only even when the seed carries non-ASCII or spaces", () => {
    // The provider and seed segments are interpolated raw — the sanitizer
    // must drop non-ASCII and collapse spaces to '-'.
    expect(
      generationDownloadFilename(
        "Nuit Tokyo",
        "wavespeed",
        "2026-10-05T08:30:00Z",
        "48\u00e921",
        "video/mp4",
        0,
        1,
      ),
    ).toBe("nuit-tokyo-wavespeed-2026-10-05-seed4821.mp4");
    expect(
      generationDownloadFilename(
        "Nuit Tokyo",
        "wavespeed",
        "2026-10-05T08:30:00Z",
        "48  21",
        "video/mp4",
        0,
        1,
      ),
    ).toBe("nuit-tokyo-wavespeed-2026-10-05-seed48-21.mp4");
  });

  it("is CR/LF-free and quote-free (header-injection safe)", () => {
    const filename = generationDownloadFilename(
      "Nuit Tokyo",
      "wavespeed",
      "2026-10-05T08:30:00Z",
      "48\r\n21",
      "video/mp4",
      0,
      1,
    );
    expect(filename).not.toMatch(/[\r\n"\\]/);
  });
});

describe("downloadGenerationOutput (the core download read)", () => {
  const getForUserMock = vi.fn();
  const signedGetUrl = vi.fn(async () => "https://signed/fresh-url");

  function registerPorts(row: GenerationRow | null, mint: typeof signedGetUrl = signedGetUrl) {
    // Ownership-aware: the port itself returns null for a foreign row.
    getForUserMock.mockImplementation(async (id: string, userId: string) =>
      row !== null && row.id === id && row.userId === userId ? row : null,
    );
    registerGenerations({
      async launch() {
        throw new Error("not used");
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser(...args: unknown[]) {
        return getForUserMock(...args);
      },
      async listForUser() {
        return [];
      },
      async touch() {
        return null;
      },
      async listStaleRunning() {
        return [];
      },
      async listStaleQueued() {
        return [];
      },
      async listPendingReconciliation() {
        return [];
      },
      async setProject() { return null; },
      async remove() { return false; },
      async setFavorite() { return null; },
      async reconcileGenerationCost() {
        return false;
      },
      async listSpendRowsForUser() { return []; }
    });
    registerStorage({
      async deleteObject() {},
      async get() { return null; },
      async put() {
        throw new Error("not used");
      },
      signedGetUrl: mint as unknown as StoragePort["signedGetUrl"],
    });
  }

  it("mints a fresh signed GET carrying the recorded contentType and the composed filename", async () => {
    registerPorts(row());
    await expect(downloadGenerationOutput("user-1", "gen-1", 0)).resolves.toEqual({
      url: "https://signed/fresh-url",
      filename: "nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4",
    });
    expect(signedGetUrl).toHaveBeenCalledTimes(1);
    expect(signedGetUrl).toHaveBeenCalledWith("generations/user-1/gen-1/0.mp4", {
      ttlSeconds: 300,
      responseContentType: "video/mp4",
      downloadFilename: "nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4",
    });
  });

  it("returns null when the row is absent (existence never leaked)", async () => {
    registerPorts(null);
    await expect(downloadGenerationOutput("user-1", "gen-absent", 0)).resolves.toBeNull();
    expect(signedGetUrl).not.toHaveBeenCalled();
  });

  it("returns null when the row is foreign (existence never leaked)", async () => {
    registerPorts(row({ userId: "user-2" }));
    await expect(downloadGenerationOutput("user-1", "gen-1", 0)).resolves.toBeNull();
    expect(signedGetUrl).not.toHaveBeenCalled();
  });

  it("returns null when the row is not completed", async () => {
    registerPorts(row({ status: "running", outputs: null }));
    await expect(downloadGenerationOutput("user-1", "gen-1", 0)).resolves.toBeNull();
    expect(signedGetUrl).not.toHaveBeenCalled();
  });

  it("returns null when the output index is out of range", async () => {
    registerPorts(row());
    await expect(downloadGenerationOutput("user-1", "gen-1", 9)).resolves.toBeNull();
    expect(signedGetUrl).not.toHaveBeenCalled();
  });

  it("throws the mint-failure outcome when the presign fails — warn carries the key, never the URL", async () => {
    registerPorts(row(), vi.fn(async () => {
      throw new Error("storage down");
    }));
    await expect(downloadGenerationOutput("user-1", "gen-1", 0)).rejects.toBeInstanceOf(
      GenerationDownloadMintError,
    );
    expect(warnMock).toHaveBeenCalledTimes(1);
    const [, meta] = warnMock.mock.calls[0]!;
    expect(meta).toMatchObject({ generationId: "gen-1", key: "generations/user-1/gen-1/0.mp4" });
    expect(JSON.stringify(warnMock.mock.calls[0])).not.toContain("https://");
  });

  it("the mint-failure error carries the route's 502 French copy", () => {
    expect(new GenerationDownloadMintError().message).toBe(DOWNLOAD_MINT_FAILURE_MESSAGE);
    expect(DOWNLOAD_MINT_FAILURE_MESSAGE).toBe(
      "Le téléchargement n'a pas pu être préparé. Réessayez.",
    );
  });
});
