import { describe, expect, it } from "vitest";

import { NextResponse, NextRequest } from "next/server";

import { hasSessionCookie, shouldRedirectToSignIn, config, proxy } from "../src/proxy";

/**
 * Story 1.2 proxy: optimistic cookie-presence gate. It can never grant access
 * (the authoritative session check is requireSession server-side); it only
 * sends cookie-less visitors to /connexion. The matcher stays narrow:
 * /api/auth, /connexion and static assets are excluded.
 */
describe("proxy cookie gate (Story 1.2)", () => {
  it("detects the better-auth session cookie in a cookie header", () => {
    expect(hasSessionCookie("better-auth.session_token=abc; other=x")).toBe(true);
    expect(hasSessionCookie("other=x; better-auth.session_token=abc")).toBe(true);
  });

  it("detects the __Secure- prefixed and chunked cookie variants", () => {
    expect(hasSessionCookie("__Secure-better-auth.session_token=abc")).toBe(true);
    expect(hasSessionCookie("__Secure-better-auth.session_token.1=abc")).toBe(true);
    expect(hasSessionCookie("better-auth.session_token.0=abc")).toBe(true);
  });

  it("ignores absent or unrelated cookies (no forgery grant)", () => {
    expect(hasSessionCookie(null)).toBe(false);
    expect(hasSessionCookie("")).toBe(false);
    expect(hasSessionCookie("better-auth_session_token=abc")).toBe(false);
    expect(hasSessionCookie("some-other.session_token=abc")).toBe(false);
    expect(hasSessionCookie("better-auth.state=abc")).toBe(false);
  });

  it("redirects cookie-less visitors on protected paths to /connexion", () => {
    expect(shouldRedirectToSignIn("/", false)).toBe(true);
    expect(shouldRedirectToSignIn("/creer", false)).toBe(true);
    expect(shouldRedirectToSignIn("/bibliotheque", false)).toBe(true);
  });

  it("never redirects when a session cookie is present", () => {
    expect(shouldRedirectToSignIn("/", true)).toBe(false);
    expect(shouldRedirectToSignIn("/depenses", true)).toBe(false);
  });

  it("excludes /connexion, /api/auth and static assets", () => {
    expect(shouldRedirectToSignIn("/connexion", false)).toBe(false);
    expect(shouldRedirectToSignIn("/api/auth/sign-in", false)).toBe(false);
    expect(shouldRedirectToSignIn("/api/auth/google/callback", false)).toBe(false);
    expect(shouldRedirectToSignIn("/_next/static/chunk.js", false)).toBe(false);
    expect(shouldRedirectToSignIn("/favicon.ico", false)).toBe(false);
  });

  it("never redirects cookie-less static assets (icons, feeds, manifests)", () => {
    expect(shouldRedirectToSignIn("/robots.txt", false)).toBe(false);
    expect(shouldRedirectToSignIn("/sitemap.xml", false)).toBe(false);
    expect(shouldRedirectToSignIn("/manifest.webmanifest", false)).toBe(false);
    expect(shouldRedirectToSignIn("/icons/logo.png", false)).toBe(false);
    expect(shouldRedirectToSignIn("/apple-touch-icon.png", false)).toBe(false);
    expect(shouldRedirectToSignIn("/opengraph-image.jpg", false)).toBe(false);
    expect(shouldRedirectToSignIn("/fonts/geist.woff2", false)).toBe(false);
  });

  it("keeps non-auth /api paths protected (never excluded as assets)", () => {
    expect(shouldRedirectToSignIn("/api/jobs", false)).toBe(true);
    expect(shouldRedirectToSignIn("/api/export.json", false)).toBe(true);
    expect(shouldRedirectToSignIn("/api/sitemap.xml", false)).toBe(true);
  });

  it("keeps the matcher narrow (never runs on /connexion, /api/auth or well-known assets)", () => {
    expect(config.matcher).toEqual([
      "/((?!connexion|api/auth|_next|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|.well-known).*)",
    ]);
  });

  it("excludes /.well-known/* paths (devtools, security.txt, ACME)", () => {
    expect(shouldRedirectToSignIn("/.well-known/appspecific/com.chrome.devservice.json", false)).toBe(false);
    expect(shouldRedirectToSignIn("/.well-known/security.txt", false)).toBe(false);
  });

  /** Minimal NextRequest stand-in — only what proxy() reads. */
  function fakeRequest(pathname: string, cookie: string | null): NextRequest {
    const url = `https://nova.example.fr${pathname}`;
    const headers = new Headers(cookie ? { cookie } : {});
    const request = new NextRequest(url, { headers });
    return request;
  }

  it("composed handler redirects cookie-less protected requests to /connexion", () => {
    const response = proxy(fakeRequest("/", null));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://nova.example.fr/connexion");
  });

  it("composed handler passes cookie-less asset requests through untouched", () => {
    const response = proxy(fakeRequest("/robots.txt", null));
    expect(NextResponse.next().status).toBe(response.status);
    expect(response.headers.get("location")).toBeNull();
  });

  it("composed handler passes authenticated requests through untouched", () => {
    const response = proxy(fakeRequest("/", "better-auth.session_token=abc"));
    expect(response.headers.get("location")).toBeNull();
  });
});
