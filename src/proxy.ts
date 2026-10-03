/**
 * Optimistic auth gate (Story 1.2). Next.js 16 renamed middleware to proxy —
 * this file lives at the src/ root per the Next 16 proxy convention
 * (node_modules/next/dist/docs/01-app/01-getting-started/16-proxy.md).
 *
 * NOT an auth check: it only tests cookie presence (the proxy runs at the
 * edge and cannot reach the database). Session forgery or expiry can never be
 * granted through it — the authoritative gate is requireSession() server-side
 * (src/core/auth/session.ts). The matcher stays narrow: /api/auth, /connexion
 * and static assets are excluded.
 */
import { NextResponse, type NextRequest } from "next/server";

/**
 * better-auth session cookie (default name, __Secure- prefixed when served
 * over HTTPS, ".N" suffixes when chunked). Presence only — never logged,
 * never forwarded.
 */
const SESSION_COOKIE_RE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token(?:\.\d+)?=/;

/** Pure predicate — unit-tested in tests/proxy.test.ts. */
export function hasSessionCookie(cookieHeader: string | null): boolean {
  return cookieHeader !== null && SESSION_COOKIE_RE.test(cookieHeader);
}

/**
 * Static assets (icons, feeds, manifests, fonts) never redirect — a cookie-less
 * asset request must not get an HTML redirect. Never applies to /api/*: every
 * non-auth API path stays protected.
 */
const STATIC_ASSET_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|map|txt|xml|webmanifest|json|woff2?)$/i;

/** Pure predicate — unit-tested in tests/proxy.test.ts. */
export function shouldRedirectToSignIn(pathname: string, hasSession: boolean): boolean {
  if (hasSession) return false;
  if (pathname === "/connexion" || pathname.startsWith("/api/auth/")) return false;
  if (pathname.startsWith("/_next") || pathname === "/favicon.ico") return false;
  // Well-known files and static assets. Non-auth /api/* paths are protected
  // first (the /api/auth branch above never lets /api/* through this filter).
  if (pathname.startsWith("/api/")) return true;
  // Everything else is a protected app surface — redirect.
  return !(
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/.well-known/") ||
    STATIC_ASSET_RE.test(pathname)
  );
}

export function proxy(request: NextRequest): NextResponse {
  const hasSession = hasSessionCookie(request.headers.get("cookie"));
  if (shouldRedirectToSignIn(request.nextUrl.pathname, hasSession)) {
    return NextResponse.redirect(new URL("/connexion", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // path-to-regexp cannot parse wildcards inside the lookahead, so only the
  // highest-frequency exclusions are listed here; the semantic guard for the
  // remaining static assets (icons, feeds, fonts) lives in the predicate above
  // — a cookie-less asset hitting the proxy still gets next(), never a redirect.
  matcher: [
    "/((?!connexion|api/auth|_next|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|.well-known).*)",
  ],
};
