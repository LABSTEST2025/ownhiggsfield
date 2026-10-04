/**
 * Port registry for the jobs port (Story 1.3) — same globalThis pattern as
 * src/core/auth/registry.ts. The persistence register module (pulled in by the
 * root layout) registers the pg-boss-backed implementation for the web
 * process; the worker composition root registers its own instance.
 */
import type { JobsPort } from "../../ports/jobs.port";

const JOBS_KEY = "__nova_jobs__";

interface RegistryGlobal {
  __nova_jobs__?: JobsPort;
}

export function registerJobs(jobs: JobsPort): void {
  (globalThis as RegistryGlobal)[JOBS_KEY] = jobs;
}

export function getJobs(): JobsPort {
  const jobs = (globalThis as RegistryGlobal)[JOBS_KEY];
  if (!jobs) {
    throw new Error(
      "Jobs port not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/persistence/register' (scoped boundary exception #3, Story 1.3).",
    );
  }
  return jobs;
}

/**
 * Port registry for the generations port (Story 2.5) — same pattern. The
 * persistence register module registers the Drizzle-backed implementation for
 * the web AND worker processes.
 */
import type { GenerationsPort } from "../../ports/generations.port";

const GENERATIONS_KEY = "__nova_generations__";

interface GenerationsRegistryGlobal {
  __nova_generations__?: GenerationsPort;
}

export function registerGenerations(generations: GenerationsPort): void {
  (globalThis as GenerationsRegistryGlobal)[GENERATIONS_KEY] = generations;
}

export function getGenerations(): GenerationsPort {
  const generations = (globalThis as GenerationsRegistryGlobal)[GENERATIONS_KEY];
  if (!generations) {
    throw new Error(
      "Generations port not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/persistence/register' (scoped boundary exception, Story 2.5).",
    );
  }
  return generations;
}
