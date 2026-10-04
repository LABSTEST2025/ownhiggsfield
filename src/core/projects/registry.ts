/**
 * Port registry for the projects port (Story 3.6) — same globalThis pattern
 * as src/core/jobs/registry.ts. The persistence register module (pulled in by
 * the root layout) registers the Drizzle-backed implementation for the web
 * process.
 */
import type { ProjectsPort } from "../../ports/projects.port";

const PROJECTS_KEY = "__nova_projects__";

interface ProjectsRegistryGlobal {
  __nova_projects__?: ProjectsPort;
}

export function registerProjects(projects: ProjectsPort): void {
  (globalThis as ProjectsRegistryGlobal)[PROJECTS_KEY] = projects;
}

export function getProjects(): ProjectsPort {
  const projects = (globalThis as ProjectsRegistryGlobal)[PROJECTS_KEY];
  if (!projects) {
    throw new Error(
      "Projects port not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/persistence/register' (scoped boundary exception, Story 3.6).",
    );
  }
  return projects;
}
