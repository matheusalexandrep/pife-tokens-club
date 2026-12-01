import { useEffect, useRef, useState } from "react";
import {
  ArrowUpFromLine,
  ChevronDown,
  ChevronUp,
  History,
  Layers,
  RectangleVertical,
} from "lucide-react";
import { SuitGlyph } from "@/components/pife/playing-card";
import {
  cardFullName,
  formatGameActionMessage,
  playerInitials,
  type GameActionEvent,
  type GameActionEventType,
} from "@/lib/pife/types";

const TOAST_VISIBLE_MS = 4400;
const TOAST_EXIT_MS = 320;
const MAX_VISIBLE_TOASTS = 3;
const MAX_HISTORY_ITEMS = 15;

type LiveToast = {
  event: GameActionEvent;
  exiting: boolean;
};

function actionMeta(type: GameActionEventType) {
  if (type === "card_drawn_from_deck") {
    return {
      tone: "deck" as const,
      label: "Monte",
      Icon: Layers,
    };
  }
  if (type === "card_drawn_from_discard") {
    return {
      tone: "pickup" as const,
      label: "Lixeira",
      Icon: RectangleVertical,
    };
  }
  return {
    tone: "discard" as const,
    label: "Descarte",
    Icon: ArrowUpFromLine,
  };
}

function PublicCardChip({ event }: { event: GameActionEvent }) {
  // Privacy guard: closed deck draws never reveal card value or suit
  if (event.type === "card_drawn_from_deck" || typeof event.card !== "number") {
    return null;
  }
  const info = cardFullName(event.card);
  return (
    <span
      className={`pife-action-card-chip ${info.red ? "is-red" : "is-black"}`}
      title={info.name}
      aria-label={info.name}
    >
      <span>{info.label}</span>
      <SuitGlyph suit={info.suit} className="pife-action-card-suit" />
    </span>
  );
}

export function PifeActionToasts({
  roomId,
  events,
  active,
}: {
  roomId: string;
  events: GameActionEvent[];
  active: boolean;
}) {
  const [toasts, setToasts] = useState<LiveToast[]>([]);
  const initializedRoomRef = useRef<string | null>(null);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>[]>>(new Map());

  const clearAllTimers = () => {
    for (const list of timersRef.current.values()) {
      for (const t of list) clearTimeout(t);
    }
    timersRef.current.clear();
  };

  useEffect(() => {
    clearAllTimers();
    seenIdsRef.current = new Set();
    initializedRoomRef.current = null;
    setToasts([]);
    return () => {
      clearAllTimers();
    };
  }, [roomId]);

  const eventsSignature = events.map((e) => e.id).join(",");

  useEffect(() => {
    if (!active) {
      if (initializedRoomRef.current !== roomId) {
        initializedRoomRef.current = roomId;
        for (const ev of events) seenIdsRef.current.add(ev.id);
      }
      return;
    }

    if (initializedRoomRef.current !== roomId) {
      initializedRoomRef.current = roomId;
      for (const ev of events) seenIdsRef.current.add(ev.id);
      return;
    }

    const fresh: GameActionEvent[] = [];
    for (const ev of events) {
      if (!seenIdsRef.current.has(ev.id)) {
        seenIdsRef.current.add(ev.id);
        fresh.push(ev);
      }
    }

    if (fresh.length === 0) return;

    const toShow = fresh.slice(-MAX_VISIBLE_TOASTS);
    setToasts((prev) => {
      const merged = [
        ...prev.filter((item) => !toShow.some((ev) => ev.id === item.event.id)),
        ...toShow.map((event) => ({ event, exiting: false })),
      ];
      return merged.slice(-MAX_VISIBLE_TOASTS);
    });

    for (const ev of toShow) {
      const existing = timersRef.current.get(ev.id);
      if (existing) {
        for (const t of existing) clearTimeout(t);
      }
      const exitTimer = setTimeout(() => {
        setToasts((prev) =>
          prev.map((item) => (item.event.id === ev.id ? { ...item, exiting: true } : item)),
        );
      }, TOAST_VISIBLE_MS);
      const removeTimer = setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.event.id !== ev.id));
        timersRef.current.delete(ev.id);
      }, TOAST_VISIBLE_MS + TOAST_EXIT_MS);
      timersRef.current.set(ev.id, [exitTimer, removeTimer]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, eventsSignature, roomId]);

  if (!active || toasts.length === 0) return null;

  return (
    <div
      className="pife-action-toast-stack"
      role="status"
      aria-live="polite"
      aria-label="Notificações de ações da mesa"
    >
      {toasts.map(({ event, exiting }) => {
        const { tone, Icon } = actionMeta(event.type);
        const message = formatGameActionMessage(event);
        return (
          <div
            key={event.id}
            className={`pife-action-toast tone-${tone} ${exiting ? "is-exiting" : ""}`}
          >
            <span className={`pife-action-icon tone-${tone}`} aria-hidden="true">
              <Icon size={14} />
            </span>
            <span className="pife-action-avatar" aria-hidden="true">
              {playerInitials(event.player_name)}
            </span>
            <span className="pife-action-text">{message}</span>
            <PublicCardChip event={event} />
          </div>
        );
      })}
    </div>
  );
}

export function PifeActionHistory({
  events,
  currentPlayerId,
}: {
  events: GameActionEvent[];
  currentPlayerId?: string | null | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const recentDesc = [...events].slice(-MAX_HISTORY_ITEMS).reverse();
  const latest = recentDesc[0] ?? null;

  return (
    <section className="pife-action-history" aria-label="Histórico de ações recentes">
      <div className="pife-action-history-bar">
        <div className="pife-action-history-latest">
          {latest ? (
            (() => {
              const { tone, Icon } = actionMeta(latest.type);
              return (
                <>
                  <span className={`pife-action-icon tone-${tone}`} aria-hidden="true">
                    <Icon size={13} />
                  </span>
                  <span className="pife-action-avatar is-sm" aria-hidden="true">
                    {playerInitials(latest.player_name)}
                  </span>
                  <span className="pife-action-latest-text">{formatGameActionMessage(latest)}</span>
                  <PublicCardChip event={latest} />
                </>
              );
            })()
          ) : (
            <span className="pife-action-empty">
              <History size={13} />
              As ações da partida aparecerão aqui em tempo real.
            </span>
          )}
        </div>
        <button
          type="button"
          className={`pife-action-history-toggle ${expanded ? "is-open" : ""}`}
          onClick={() => setExpanded((v) => !v)}
          disabled={recentDesc.length === 0}
          aria-expanded={expanded}
        >
          <History size={13} />
          <span>Histórico</span>
          {recentDesc.length > 0 && <span className="pife-action-count">{recentDesc.length}</span>}
          {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      {expanded && recentDesc.length > 0 && (
        <ul className="pife-action-history-list">
          {recentDesc.map((event) => {
            const { tone, label, Icon } = actionMeta(event.type);
            const isSelf = Boolean(currentPlayerId && event.player_id === currentPlayerId);
            return (
              <li
                key={event.id}
                className={`pife-action-history-item tone-${tone} ${isSelf ? "is-self" : ""}`}
              >
                <span className={`pife-action-icon tone-${tone}`} aria-hidden="true">
                  <Icon size={12} />
                </span>
                <span className="pife-action-avatar is-xs" aria-hidden="true">
                  {playerInitials(event.player_name)}
                </span>
                <span className="pife-action-history-msg">{formatGameActionMessage(event)}</span>
                <PublicCardChip event={event} />
                <span className={`pife-action-tag tone-${tone}`}>{label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
