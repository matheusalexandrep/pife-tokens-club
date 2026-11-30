import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { pokerRevision } from "@/lib/poker/poker.functions";
import { usePlayer } from "@/components/pife/player-context";

export function usePokerUpdates(room?: string) {
  const query = useQueryClient();
  const checkRevision = useServerFn(pokerRevision);
  const { player } = usePlayer();
  const [connected, setConnected] = useState(true);
  const lastRevision = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    lastRevision.current = null;

    const refresh = () => {
      void query.invalidateQueries({
        queryKey: room ? ["poker-room", room] : ["poker-lobbies"],
      });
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
        const signature = info
          ? `${info.revision}:${info.status}:${info.player_count}:${info.phase ?? ""}`
          : "missing";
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
