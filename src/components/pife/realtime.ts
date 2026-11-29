import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { roomRevision } from "@/lib/pife/game.functions";
import type { HandMotion } from "@/lib/pife/types";
import { usePlayer } from "./player-context";

export function useLobbyUpdates(
  room?: string,
  onMotions?: (motions: Record<string, HandMotion>) => void,
) {
  const query = useQueryClient();
  const checkRevision = useServerFn(roomRevision);
  const { player } = usePlayer();
  const [connected, setConnected] = useState(true);
  const lastRevision = useRef<string | null>(null);
  const onMotionsRef = useRef(onMotions);
  onMotionsRef.current = onMotions;

  useEffect(() => {
    let active = true;
    lastRevision.current = null;

    const refresh = () => {
      void query.invalidateQueries({ queryKey: room ? ["room", room] : ["lobbies"] });
    };

    const poll = async () => {
      if (!active || document.visibilityState !== "visible") return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setConnected(false);
        return;
      }
      if (!room) {
        setConnected(true);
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
        setConnected(true);
        if (info?.motions && onMotionsRef.current) {
          onMotionsRef.current(info.motions);
        }
        const signature = info ? `${info.revision}:${info.status}:${info.player_count}` : "missing";
        if (lastRevision.current !== null && lastRevision.current !== signature) {
          refresh();
        }
        lastRevision.current = signature;
      } catch {
        if (active) setConnected(false);
      }
    };

    const intervalMs = room ? 750 : 4000;
    const timer = setInterval(() => {
      void poll();
    }, intervalMs);

    const onOnline = () => {
      setConnected(true);
      refresh();
    };
    const onOffline = () => setConnected(false);
    const onFocus = () => refresh();

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onFocus);
    };
  }, [checkRevision, player, query, room]);

  return connected;
}
