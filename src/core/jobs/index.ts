/**
 * core/jobs — job subdomain seam (Story 1.3): only the port registry lives
 * here for now; generation jobs arrive with Epic 2 (AD-4, core/jobs policy).
 */
export { getJobs, registerJobs } from "./registry";
