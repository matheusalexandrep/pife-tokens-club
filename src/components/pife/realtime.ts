import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export function useLobbyUpdates(room?: string) {
  const query = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let subscribed = false;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void query.invalidateQueries({ queryKey: room ? ["room", room] : ["lobbies"] });
      }, 100);
    };
    const channel = supabase.channel(`lobby-${room ?? "list"}-${crypto.randomUUID()}`).on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "lobbies",
        filter: room ? `id=eq.${room}` : "private=eq.false",
      },
      refresh,
    );
    if (!room) {
      channel
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "lobbies", filter: "private=eq.false" },
          refresh,
        )
        .on("postgres_changes", { event: "DELETE", schema: "public", table: "lobbies" }, refresh);
    }
    channel.subscribe((status) => {
      setConnected(status === "SUBSCRIBED");
      if (status === "SUBSCRIBED") {
        if (subscribed) refresh();
        subscribed = true;
      }
    });
    const onFocus = () => refresh();
    window.addEventListener("online", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
      window.removeEventListener("online", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [query, room]);

  return connected;
}
