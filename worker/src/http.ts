// Response plumbing. Small on purpose: eight routes do not need a framework.

import type { Env } from "./env.js";

export function corsHeaders(env: Env, request?: Request): Record<string, string> {
  // Allow the configured origin, or reflect the request origin if present.
  // Falls back to "*" for public GET routes when no origin is configured.
  let origin = env.ALLOWED_ORIGIN ?? "*";
  if (request && env.ALLOWED_ORIGIN === undefined) {
    const requestOrigin = request.headers.get("Origin");
    if (requestOrigin) origin = requestOrigin;
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Admin-Token",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

export function json(env: Env, body: unknown, status = 200, request?: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(env, request) },
  });
}

export function preflight(env: Env, request?: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(env, request) });
}

/**
 * Admin routes expose chat identifiers and delivery status. Without a
 * configured token they refuse rather than fall open.
 */
export function adminAllowed(env: Env, request: Request): boolean | "unconfigured" {
  if (!env.ADMIN_TOKEN) return "unconfigured";
  const provided = request.headers.get("X-Admin-Token");
  return Boolean(provided && provided === env.ADMIN_TOKEN);
}
