import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { gameAction, reportHandMotion, roomRevision } from "@/lib/pife/game.functions";
import type { HandMotion, HandMotionKind } from "@/lib/pife/types";
import { acquireWsChannel, type WsConnectionStatus } from "@/lib/ws/client";
import { roomSnapshotSignature, type PifeActionName } from "@/lib/ws/protocol";
import { usePlayer } from "./player-context";

export function usePifeWsAction(room?: string) {
  const actHttp = useServerFn(gameAction);

  return useCallback(
    async (params: {
      action: PifeActionName;
      room?: string;
      player_id: string;
      player_secret: string;
      payload?: Record<string, string | number | boolean>;
    }): Promise<string | null> => {
      const channel = acquireWsChannel("pife", room);
      return channel.sendAction(params, () =>
        actHttp({
          data: {
            action: params.action,
            player_id: params.player_id,
            player_secret: params.player_secret,
            ...(params.room ? { room: params.room } : {}),
            ...(params.payload && Object.keys(params.payload).length > 0
              ? { payload: params.payload }
              : {}),
          },
        }),
      );
    },
    [actHttp, room],
  );
}

export function useLobbyUpdates(
  room?: string,
  onMotions?: (motions: Record<string, HandMotion>) => void,
) {
  const query = useQueryClient();
  const checkRevision = useServerFn(roomRevision);
  const sendMotionHttp = useServerFn(reportHandMotion);
  const { player } = usePlayer();
  const [status, setStatus] = useState<WsConnectionStatus>("connecting");
  const lastSignatureRef = useRef<string | null>(null);
  const motionsMapRef = useRef<Record<string, HandMotion>>({});
  const onMotionsRef = useRef(onMotions);
  onMotionsRef.current = onMotions;

  useEffect(() => {
    let active = true;
    lastSignatureRef.current = null;
    motionsMapRef.current = {};

    const refresh = () => {
      void query.invalidateQueries({ queryKey: room ? ["room", room] : ["lobbies"] });
    };

    const channel = acquireWsChannel("pife", room);
    if (player) {
      channel.setAuth({ player_id: player.id, player_secret: player.secret });
    }

    const unsubscribe = channel.subscribe({
      onStatus(next) {
        if (active) setStatus(next);
      },
      onRoomChanged(snapshot) {
        if (!active || !room) return;
        if (snapshot.motions && onMotionsRef.current) {
          motionsMapRef.current = { ...motionsMapRef.current, ...snapshot.motions };
          onMotionsRef.current({ ...motionsMapRef.current });
        }
        const sig = roomSnapshotSignature(snapshot);
        if (lastSignatureRef.current !== sig) {
          lastSignatureRef.current = sig;
          refresh();
        }
      },
      onLobbiesChanged() {
        if (!active || room) return;
        refresh();
      },
      onMotion(userId, motion) {
        if (!active || !room || !onMotionsRef.current) return;
        const now = Date.now();
        const pruned: Record<string, HandMotion> = {};
        for (const [uid, existing] of Object.entries(motionsMapRef.current)) {
          const ts = existing.updated_at ? Date.parse(existing.updated_at) : 0;
          if (now - ts < 8_000) pruned[uid] = existing;
        }
        if (motion) {
          pruned[userId] = motion;
        } else {
          delete pruned[userId];
        }
        motionsMapRef.current = pruned;
        onMotionsRef.current(pruned);
      },
      onReconnected() {
        if (!active) return;
        refresh();
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [player, query, room]);

  // Fallback polling ONLY when WebSocket cannot connect in the current network/runtime
  useEffect(() => {
    if (status !== "fallback") return;
    let active = true;

    const refresh = () => {
      void query.invalidateQueries({ queryKey: room ? ["room", room] : ["lobbies"] });
    };

    const poll = async () => {
      if (!active || document.visibilityState !== "visible") return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (!room) {
        refresh();
        return;
      }
      try {
        const info = await checkRevision({
          data: {
            room,
            ...(player ? { player_id: player.id, player_secret: player.secret } : {}),
          },
        });
        if (!active) return;
        if (info?.motions && onMotionsRef.current) {
          onMotionsRef.current(info.motions);
        }
        const sig = info ? `${info.revision}:${info.status}:${info.player_count}:` : "deleted";
        if (lastSignatureRef.current !== null && lastSignatureRef.current !== sig) {
          refresh();
        }
        lastSignatureRef.current = sig;
      } catch {
        // Ignore transient fallback errors
      }
    };

    const timer = setInterval(
      () => {
        void poll();
      },
      room ? 1500 : 5000,
    );

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [checkRevision, player, query, room, status]);

  const sendAction = usePifeWsAction(room);

  const sendMotion = useCallback(
    (params: { kind: HandMotionKind; from_idx?: number; to_idx?: number; seq?: number }) => {
      if (!room || !player) return;
      const channel = acquireWsChannel("pife", room);
      channel.sendMotion(
        {
          ...params,
          player_id: player.id,
          player_secret: player.secret,
        },
        () =>
          sendMotionHttp({
            data: {
              room,
              player_id: player.id,
              player_secret: player.secret,
              kind: params.kind,
              ...(params.from_idx !== undefined ? { from_idx: params.from_idx } : {}),
              ...(params.to_idx !== undefined ? { to_idx: params.to_idx } : {}),
              ...(params.seq !== undefined ? { seq: params.seq } : {}),
            },
          }),
      );
    },
    [player, room, sendMotionHttp],
  );

  const requestSync = useCallback(() => {
    if (!room) return;
    acquireWsChannel("pife", room).requestSync();
  }, [room]);

  const connected =
    status === "connected" ||
    status === "connecting" ||
    (status === "fallback" && (typeof navigator === "undefined" || navigator.onLine));

  return {
    connected,
    wsConnected: status === "connected",
    status,
    sendAction,
    sendMotion,
    requestSync,
  };
}
