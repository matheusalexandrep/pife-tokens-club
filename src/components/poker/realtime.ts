import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { pokerAction, pokerRevision } from "@/lib/poker/poker.functions";
import { usePlayer } from "@/components/pife/player-context";
import { acquireWsChannel, type WsConnectionStatus } from "@/lib/ws/client";
import { roomSnapshotSignature, type PokerActionName } from "@/lib/ws/protocol";

export function usePokerWsAction(room?: string) {
  const actHttp = useServerFn(pokerAction);

  return useCallback(
    async (params: {
      action: PokerActionName;
      room?: string;
      player_id: string;
      player_secret: string;
      payload?: Record<string, string | number | boolean>;
    }): Promise<string | null> => {
      const channel = acquireWsChannel("poker", room);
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

export function usePokerUpdates(room?: string) {
  const query = useQueryClient();
  const checkRevision = useServerFn(pokerRevision);
  const { player } = usePlayer();
  const [status, setStatus] = useState<WsConnectionStatus>("connecting");
  const lastSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    lastSignatureRef.current = null;

    const refresh = () => {
      void query.invalidateQueries({
        queryKey: room ? ["poker-room", room] : ["poker-lobbies"],
      });
    };

    const channel = acquireWsChannel("poker", room);
    if (player) {
      channel.setAuth({ player_id: player.id, player_secret: player.secret });
    }

    const unsubscribe = channel.subscribe({
      onStatus(next) {
        if (active) setStatus(next);
      },
      onRoomChanged(snapshot) {
        if (!active || !room) return;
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
      void query.invalidateQueries({
        queryKey: room ? ["poker-room", room] : ["poker-lobbies"],
      });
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
        const sig = info
          ? `${info.revision}:${info.status}:${info.player_count}:${info.phase ?? ""}`
          : "deleted";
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

  const sendAction = usePokerWsAction(room);

  const requestSync = useCallback(() => {
    if (!room) return;
    acquireWsChannel("poker", room).requestSync();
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
    requestSync,
  };
}
