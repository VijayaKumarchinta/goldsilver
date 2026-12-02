// Response plumbing. Small on purpose: eight routes do not need a framework.

import type { Env } from "./env.js";

export function corsHeaders(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN ?? "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Admin-Token",
    "Access-Control-Max-Age": "86400",
  };
}

export function json(env: Env, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(env) },
  });
}

export function preflight(env: Env): Response {
  return new Response(null, { status: 204, headers: corsHeaders(env) });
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
