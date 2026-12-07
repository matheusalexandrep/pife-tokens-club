import type { HandMotion } from "@/lib/pife/types";
import type { CloudflareWorkerEnv } from "./cloudflare-types";
import { buildChannelKey, type WsGame } from "./protocol";

export type LocalWsNotifyPayload =
  | { type: "room_notify"; game: WsGame; roomId: string }
  | { type: "lobbies_notify"; game: WsGame }
  | { type: "motion_notify"; roomId: string; user_id: string; motion: HandMotion | null };

type LocalWsBridge = (payload: LocalWsNotifyPayload) => void | Promise<void>;

function getGlobalBridge(): LocalWsBridge | undefined {
  return (globalThis as { __pifeWsNotify__?: LocalWsBridge }).__pifeWsNotify__;
}

function getCloudflareEnv(): CloudflareWorkerEnv | undefined {
  return (globalThis as { __env__?: CloudflareWorkerEnv }).__env__;
}

export async function notifyWsRoomChanged(game: WsGame, roomId: string): Promise<void> {
  const local = getGlobalBridge();
  if (local) {
    try {
      await local({ type: "room_notify", game, roomId });
    } catch {
      // Non-fatal in dev
    }
    return;
  }

  const hub = getCloudflareEnv()?.ROOM_HUB;
  if (!hub) return;
  try {
    const channelKey = buildChannelKey(game, roomId);
    const stub = hub.get(hub.idFromName(channelKey));
    await stub.fetch("https://internal/notify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "room", game, roomId }),
    });
  } catch {
    // Non-fatal fallback notification
  }
}

export async function notifyWsLobbiesChanged(game: WsGame): Promise<void> {
  const local = getGlobalBridge();
  if (local) {
    try {
      await local({ type: "lobbies_notify", game });
    } catch {
      // Non-fatal in dev
    }
    return;
  }

  const hub = getCloudflareEnv()?.ROOM_HUB;
  if (!hub) return;
  try {
    const channelKey = buildChannelKey(game);
    const stub = hub.get(hub.idFromName(channelKey));
    await stub.fetch("https://internal/notify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "lobbies", game }),
    });
  } catch {
    // Non-fatal fallback notification
  }
}

export async function notifyWsHandMotion(
  roomId: string,
  user_id: string,
  motion: HandMotion | null,
): Promise<void> {
  const local = getGlobalBridge();
  if (local) {
    try {
      await local({ type: "motion_notify", roomId, user_id, motion });
    } catch {
      // Non-fatal in dev
    }
    return;
  }

  const hub = getCloudflareEnv()?.ROOM_HUB;
  if (!hub) return;
  try {
    const channelKey = buildChannelKey("pife", roomId);
    const stub = hub.get(hub.idFromName(channelKey));
    await stub.fetch("https://internal/notify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "motion", game: "pife", roomId, user_id, motion }),
    });
  } catch {
    // Non-fatal fallback notification
  }
}
