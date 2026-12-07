import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import type { CloudflareWorkerEnv } from "./lib/ws/cloudflare-types";
import { parseWsRoute } from "./lib/ws/protocol";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

function resolveCloudflareEnv(request: Request, env: unknown): CloudflareWorkerEnv | undefined {
  const fromArg =
    env && typeof env === "object" && "ROOM_HUB" in env ? (env as CloudflareWorkerEnv) : undefined;
  if (fromArg?.ROOM_HUB) return fromArg;

  const fromReq = (request as { runtime?: { cloudflare?: { env?: CloudflareWorkerEnv } } }).runtime
    ?.cloudflare?.env;
  if (fromReq?.ROOM_HUB) return fromReq;

  const fromGlobal = (globalThis as { __env__?: CloudflareWorkerEnv }).__env__;
  if (fromGlobal?.ROOM_HUB) return fromGlobal;

  return fromArg ?? fromReq ?? fromGlobal;
}

async function maybeHandleWebSocket(request: Request, env: unknown): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/ws/")) return null;

  const parsed = parseWsRoute(url.pathname);
  if (!parsed) {
    return new Response("Invalid WebSocket route", { status: 404 });
  }

  const cfEnv = resolveCloudflareEnv(request, env);
  if (!cfEnv?.ROOM_HUB) {
    return new Response("WebSocket hub unavailable in this runtime", { status: 501 });
  }

  const stub = cfEnv.ROOM_HUB.get(cfEnv.ROOM_HUB.idFromName(parsed.channelKey));
  return stub.fetch(request);
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const wsResponse = await maybeHandleWebSocket(request, env);
      if (wsResponse) return wsResponse;

      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
