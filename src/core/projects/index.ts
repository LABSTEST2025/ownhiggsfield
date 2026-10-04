/**
 * core/projects — one-level project subdomain (Story 3.6). Every web mutation
 * of a project goes through these functions; the ProjectsPort implementation
 * is registered by a side-effect module (src/adapters/persistence/register.ts).
 */
export {
  createProject,
  deleteProject,
  listProjects,
  renameProject,
  validateProjectName,
  ProjectAccessError,
  ProjectValidationError,
  PROJECT_EMPTY_NAME_MESSAGE,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_TOO_LONG_MESSAGE,
  PROJECT_UNKNOWN_MESSAGE,
} from "./service";
export { getProjects, registerProjects } from "./registry";
