import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeft,
  BellRing,
  Coins,
  Copy,
  LogOut,
  Shuffle,
  Sparkles,
  Trophy,
  ArrowDownToLine,
  ArrowUpFromLine,
  Users,
  Wifi,
  WifiOff,
  Clock,
  RotateCw,
  UserRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AppShell } from "@/components/pife/app-shell";
import { usePlayer } from "@/components/pife/player-context";
import { CardBack3D, PlayingCard } from "@/components/pife/playing-card";
import { useLobbyUpdates } from "@/components/pife/realtime";
import {
  isSoundEnabled,
  playCardDiscardSound,
  playCardDrawSound,
  playCountdownTick,
  playMyTurnAlert,
  playShowdownWinSound,
  playTurnChime,
  setSoundEnabled,
  unlockTurnAudio,
} from "@/components/pife/sound";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { gameAction, reportHandMotion, roomState } from "@/lib/pife/game.functions";
import {
  buildOrderedTableSeats,
  canWinHand,
  canWinWithDiscard,
  LEAVE_RETURN_GRACE_SECONDS,
  leaveReturnRemainingSeconds,
  lobbyEmptyRemainingSeconds,
  lobbyLossPenalty,
  lobbyMatchTokens,
  orderCards,
  playerDisplayName,
  playerInitials,
  tokenFormat,
  TURN_CRITICAL_SECONDS,
  TURN_TIMEOUT_SECONDS,
  TURN_WARNING_SECONDS,
  type HandMotion,
  type HandMotionKind,
} from "@/lib/pife/types";
import { toast } from "sonner";

export const Route = createFileRoute("/sala/$roomId")({
  head: () => ({
    meta: [
      { title: "Mesa de Pife — Pife Club" },
      { name: "description", content: "Participe da mesa de Pife em tempo real com seus amigos." },
      { property: "og:title", content: "Mesa de Pife — Pife Club" },
      {
        property: "og:description",
        content: "Acompanhe sua rodada e jogue suas cartas no Pife Club.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: GameRoom,
});

type DragState = {
  source: "hand" | "deck" | "discard";
  cardId: number | null;
  dragStartIdx: number;
  dragCurrentIdx: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  tilt: number;
  tiltX: number;
  tiltY: number;
  active: boolean;
  overZone: "none" | "table" | "hand";
};

type FlyingCard = {
  key: number;
  cardId: number | null;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  width: number;
  height: number;
  fromRotateX: number;
  fromRotateY: number;
  fromRotateZ: number;
  toRotateX: number;
  toRotateY: number;
  toRotateZ: number;
  startFaceDown: boolean;
  endFaceDown: boolean;
  scaleFrom: number;
  scaleTo: number;
  mini?: boolean;
  started: boolean;
};

type FlightOptions = {
  fromRotateX?: number;
  fromRotateY?: number;
  fromRotateZ?: number;
  toRotateX?: number;
  toRotateY?: number;
  toRotateZ?: number;
  startFaceDown?: boolean;
  endFaceDown?: boolean;
  scaleFrom?: number;
  scaleTo?: number;
  mini?: boolean;
};

function GameRoom() {
  const { roomId } = Route.useParams();
  const { player, ready, hasName, setName } = usePlayer();
  const get = useServerFn(roomState);
  const act = useServerFn(gameAction);
  const sendMotion = useServerFn(reportHandMotion);
  const query = useQueryClient();
  const navigate = useNavigate();
  const [liveMotions, setLiveMotions] = useState<Record<string, HandMotion>>({});
  const [opponentMovingOrigin, setOpponentMovingOrigin] = useState<Record<string, number>>({});
  const [opponentMovedSlot, setOpponentMovedSlot] = useState<Record<string, number>>({});
  const [opponentSorting, setOpponentSorting] = useState<Record<string, boolean>>({});
  const connected = useLobbyUpdates(roomId, setLiveMotions);

  const {
    data: room,
    error,
    isPending,
  } = useQuery({
    queryKey: ["room", roomId, player?.id],
    queryFn: () => {
      if (!player) throw new Error("Sessão indisponível.");
      return get({
        data: { room: roomId, player_id: player.id, player_secret: player.secret },
      });
    },
    enabled: ready && !!player && hasName,
    retry: false,
  });

  const [nameInput, setNameInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [hand, setHand] = useState<number[]>([]);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [flyingCards, setFlyingCards] = useState<FlyingCard[]>([]);
  const [justArrivedCard, setJustArrivedCard] = useState<number | null>(null);
  const [dealingWave, setDealingWave] = useState(false);
  const [sortingWave, setSortingWave] = useState(false);
  const [discardLandedKey, setDiscardLandedKey] = useState(0);
  const [leave, setLeave] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [emptySeconds, setEmptySeconds] = useState<number | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [turnAlert, setTurnAlert] = useState<{
    kind: "turn" | "steal";
    title: string;
    subtitle: string;
  } | null>(null);

  useEffect(() => {
    setSoundOn(isSoundEnabled());
    try {
      window.sessionStorage.removeItem("pife_return_grace_v1");
    } catch {
      // Ignore storage failures
    }
    const unlock = () => unlockTurnAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, [roomId]);

  const tableAreaRef = useRef<HTMLDivElement | null>(null);
  const deckPileRef = useRef<HTMLDivElement | null>(null);
  const discardPileRef = useRef<HTMLDivElement | null>(null);
  const handAreaRef = useRef<HTMLDivElement | null>(null);
  const pendingInsertIndexRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const flightTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const arrivalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sortTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const turnAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleMotionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMotionSentRef = useRef<{ sig: string; at: number }>({ sig: "", at: 0 });
  const seenMotionSeqRef = useRef<Map<string, number>>(new Map());
  const oppTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const prevTableSnapshotRef = useRef<{
    round: number;
    phase: string;
    deckCount: number;
    topDiscard: number | null;
    lastDiscardBy: string | null;
    turnId: string | null;
  } | null>(null);

  const showTurnAlert = useCallback(
    (alert: { kind: "turn" | "steal"; title: string; subtitle: string }) => {
      if (turnAlertTimerRef.current) clearTimeout(turnAlertTimerRef.current);
      setTurnAlert(alert);
      turnAlertTimerRef.current = setTimeout(() => {
        setTurnAlert(null);
      }, 3600);
    },
    [],
  );

  const own = room?.players.find((p) => p.user_id === player?.id);
  const ownWaiting = Boolean(own?.waiting_next_match);
  const ownWaitingRound = Boolean(own?.waiting_next_round);
  const ownEliminated = Boolean(!ownWaiting && (own?.eliminated || (own && own.points <= 0)));
  const ownSittingOut = ownWaiting || ownWaitingRound;
  const myTurn = room?.turn_id === player?.id;
  const isHost = room?.lobby.host_id === player?.id;
  const hostStillActive = Boolean(
    room?.players.some((p) => p.user_id === room.lobby.host_id && !p.abandoned),
  );
  const canStartNewMatch = Boolean(
    room &&
    room.lobby.status === "finished" &&
    !own?.abandoned &&
    (isHost || !hostStillActive) &&
    room.players.filter((p) => !p.abandoned && !p.left_at).length >= 2,
  );
  const waitingNextMatchCount =
    room?.players.filter((p) => p.waiting_next_match && !p.abandoned).length ?? 0;
  const matchTokens = room ? lobbyMatchTokens(room.lobby) : 10;
  const lossPenalty = room ? lobbyLossPenalty(room.lobby) : 1;
  const roundNumber = room?.round_number ?? 1;

  const findName = (id: string | null | undefined) => {
    const found = room?.players.find((p) => p.user_id === id);
    return playerDisplayName(found, id);
  };
  const ownName = own ? playerDisplayName(own, player?.id) : player?.name?.trim() || "Você";
  const activePlayerName = findName(room?.turn_id);

  const previousPlayers = useRef<Map<string, string> | null>(null);
  const memberKey =
    room?.players
      .filter((p) => !p.abandoned)
      .map((p) => `${p.user_id}:${playerDisplayName(p)}`)
      .join("|") ?? "";

  useEffect(() => {
    if (!room) return;
    const current = new Map<string, string>();
    for (const p of room.players) {
      if (!p.abandoned) current.set(p.user_id, playerDisplayName(p));
    }
    if (previousPlayers.current) {
      for (const [id, name] of current) {
        if (id !== player?.id && !previousPlayers.current.has(id)) {
          toast.success(`${name} entrou na sala.`);
        }
      }
      for (const [id, name] of previousPlayers.current) {
        if (id !== player?.id && !current.has(id)) {
          toast.info(`${name} saiu da sala.`);
        }
      }
    }
    previousPlayers.current = current;
  }, [memberKey, player?.id, room]);

  const handKey = own?.hand.join(",") ?? "";
  useEffect(() => {
    const next = handKey ? handKey.split(",").map(Number) : [];
    setHand((previous) => {
      const kept = previous.filter((c) => next.includes(c));
      const added = next.filter((c) => !previous.includes(c));
      if (added.length >= 6 && next.length >= 6) {
        setDealingWave(true);
        if (dealTimerRef.current) clearTimeout(dealTimerRef.current);
        dealTimerRef.current = setTimeout(() => setDealingWave(false), 950);
      }
      if (added.length === 1 && previous.length > 0) {
        const arrived = added[0] ?? null;
        if (arrived !== null) {
          setJustArrivedCard(arrived);
          if (arrivalTimerRef.current) clearTimeout(arrivalTimerRef.current);
          arrivalTimerRef.current = setTimeout(() => setJustArrivedCard(null), 480);
        }
        const targetIdx = pendingInsertIndexRef.current;
        pendingInsertIndexRef.current = null;
        if (targetIdx !== null) {
          const clamped = Math.max(0, Math.min(kept.length, targetIdx));
          const merged = [...kept];
          merged.splice(clamped, 0, ...added);
          return merged;
        }
      } else {
        pendingInsertIndexRef.current = null;
      }
      return [...kept, ...added];
    });
    setSelected(null);
  }, [handKey]);

  useEffect(
    () => () => {
      for (const timer of flightTimersRef.current) clearTimeout(timer);
      flightTimersRef.current.clear();
      for (const timer of oppTimersRef.current) clearTimeout(timer);
      oppTimersRef.current.clear();
      if (arrivalTimerRef.current) clearTimeout(arrivalTimerRef.current);
      if (dealTimerRef.current) clearTimeout(dealTimerRef.current);
      if (sortTimerRef.current) clearTimeout(sortTimerRef.current);
      if (turnAlertTimerRef.current) clearTimeout(turnAlertTimerRef.current);
      if (idleMotionTimerRef.current) clearTimeout(idleMotionTimerRef.current);
    },
    [],
  );

  const emitHandMotion = useCallback(
    (kind: HandMotionKind, fromIdx?: number, toIdx?: number, force = false) => {
      if (!player || room?.lobby.status !== "playing" || ownSittingOut || ownEliminated) return;
      const now = Date.now();
      const sig = `${kind}:${fromIdx ?? ""}:${toIdx ?? ""}`;
      if (
        !force &&
        lastMotionSentRef.current.sig === sig &&
        now - lastMotionSentRef.current.at < 350
      ) {
        return;
      }
      if (!force && kind === "drag_hand" && now - lastMotionSentRef.current.at < 260) {
        return;
      }
      lastMotionSentRef.current = { sig, at: now };
      if (idleMotionTimerRef.current) {
        clearTimeout(idleMotionTimerRef.current);
        idleMotionTimerRef.current = null;
      }
      void sendMotion({
        data: {
          room: roomId,
          player_id: player.id,
          player_secret: player.secret,
          kind,
          ...(fromIdx !== undefined ? { from_idx: Math.max(0, Math.min(9, fromIdx)) } : {}),
          ...(toIdx !== undefined ? { to_idx: Math.max(0, Math.min(9, toIdx)) } : {}),
          seq: now,
        },
      });
    },
    [ownEliminated, ownSittingOut, player, room?.lobby.status, roomId, sendMotion],
  );

  useEffect(() => {
    if (!room || room.lobby.player_count > 0) {
      setEmptySeconds(null);
      return;
    }
    const tick = () => setEmptySeconds(lobbyEmptyRemainingSeconds(room.lobby));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [room]);

  const clockOffsetRef = useRef(0);
  useEffect(() => {
    if (!room?.server_now) return;
    const serverMs = Date.parse(room.server_now);
    if (!Number.isNaN(serverMs)) {
      clockOffsetRef.current = serverMs - Date.now();
    }
  }, [room?.server_now]);

  useEffect(() => {
    const updatedAtMs = room?.updated_at ? Date.parse(room.updated_at) : null;
    const tick = () => {
      const syncedNow = Date.now() + clockOffsetRef.current;
      setNowMs(syncedNow);
      setSeconds(
        updatedAtMs !== null && !Number.isNaN(updatedAtMs)
          ? Math.max(0, TURN_TIMEOUT_SECONDS - Math.floor((syncedNow - updatedAtMs) / 1000))
          : TURN_TIMEOUT_SECONDS,
      );
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [room?.updated_at]);

  const launchFlight = useCallback(
    (
      cardId: number | null,
      from: { x: number; y: number; width: number; height: number },
      to: { x: number; y: number },
      options: FlightOptions = {},
    ) => {
      const key = Date.now() + Math.random();
      const item: FlyingCard = {
        key,
        cardId,
        fromX: from.x,
        fromY: from.y,
        toX: to.x,
        toY: to.y,
        width: from.width,
        height: from.height,
        fromRotateX: options.fromRotateX ?? 18,
        fromRotateY: options.fromRotateY ?? 0,
        fromRotateZ: options.fromRotateZ ?? 0,
        toRotateX: options.toRotateX ?? 0,
        toRotateY: options.toRotateY ?? 0,
        toRotateZ: options.toRotateZ ?? 0,
        startFaceDown: options.startFaceDown ?? cardId === null,
        endFaceDown: options.endFaceDown ?? cardId === null,
        scaleFrom: options.scaleFrom ?? 1.06,
        scaleTo: options.scaleTo ?? 1,
        ...(options.mini ? { mini: true } : {}),
        started: false,
      };
      setFlyingCards((prev) => [...prev.slice(-4), item]);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setFlyingCards((curr) => curr.map((c) => (c.key === key ? { ...c, started: true } : c)));
        });
      });
      const timer = setTimeout(() => {
        flightTimersRef.current.delete(timer);
        setFlyingCards((curr) => curr.filter((c) => c.key !== key));
      }, 390);
      flightTimersRef.current.add(timer);
    },
    [],
  );

  // Detect opponent card movements and animate them in 3D across the table
  useEffect(() => {
    if (!room || room.lobby.status !== "playing") {
      prevTableSnapshotRef.current = null;
      return;
    }
    const curr = {
      round: room.round_number ?? 1,
      phase: room.phase,
      deckCount: room.deck_count,
      topDiscard: room.top_discard,
      lastDiscardBy: room.last_discard_by ?? null,
      turnId: room.turn_id,
    };
    const prev = prevTableSnapshotRef.current;
    prevTableSnapshotRef.current = curr;
    if (!prev || prev.round !== curr.round) return;

    if (curr.topDiscard !== null && curr.topDiscard !== prev.topDiscard) {
      setDiscardLandedKey((k) => k + 1);
    }

    const deckRect = deckPileRef.current?.getBoundingClientRect();
    const discardRect = discardPileRef.current?.getBoundingClientRect();
    const findSeatRect = (userId: string | null) => {
      if (!userId || !tableAreaRef.current) return null;
      const fanEl = tableAreaRef.current.querySelector<HTMLElement>(
        `[data-seat-user="${userId}"] .opponent-hand-fan`,
      );
      if (fanEl) return fanEl.getBoundingClientRect();
      return (
        tableAreaRef.current
          .querySelector<HTMLElement>(`[data-seat-user="${userId}"]`)
          ?.getBoundingClientRect() ?? null
      );
    };

    // 1. Opponent drew from deck or picked up discard
    if (
      prev.phase === "draw" &&
      curr.phase === "discard" &&
      curr.turnId &&
      curr.turnId !== player?.id
    ) {
      const seatRect = findSeatRect(curr.turnId);
      if (seatRect) {
        const target = {
          x: seatRect.left + seatRect.width / 2 - 28,
          y: seatRect.top + seatRect.height / 2 - 40,
        };
        if (curr.deckCount < prev.deckCount && deckRect) {
          if (soundOn) playCardDrawSound(true);
          launchFlight(
            null,
            { x: deckRect.left, y: deckRect.top, width: deckRect.width, height: deckRect.height },
            target,
            {
              fromRotateX: 24,
              fromRotateY: -18,
              fromRotateZ: -8,
              toRotateX: -12,
              toRotateY: 16,
              toRotateZ: 6,
              startFaceDown: true,
              endFaceDown: true,
              scaleFrom: 1,
              scaleTo: 0.72,
            },
          );
        } else if (curr.deckCount === prev.deckCount && prev.topDiscard !== null && discardRect) {
          if (soundOn) playCardDrawSound(true);
          launchFlight(
            prev.topDiscard,
            {
              x: discardRect.left,
              y: discardRect.top,
              width: discardRect.width,
              height: discardRect.height,
            },
            target,
            {
              fromRotateX: 16,
              fromRotateY: 0,
              fromRotateZ: 6,
              toRotateX: -14,
              toRotateY: 0,
              toRotateZ: -8,
              startFaceDown: false,
              endFaceDown: true,
              scaleFrom: 1,
              scaleTo: 0.72,
            },
          );
        }
      }
    }

    // 2. Opponent discarded a card onto the table (flip from back to face-up in 3D!)
    if (
      curr.topDiscard !== null &&
      curr.topDiscard !== prev.topDiscard &&
      curr.lastDiscardBy &&
      curr.lastDiscardBy !== player?.id &&
      discardRect
    ) {
      if (soundOn) playCardDiscardSound(true);
      const seatRect = findSeatRect(curr.lastDiscardBy);
      if (seatRect) {
        launchFlight(
          curr.topDiscard,
          {
            x: seatRect.left + seatRect.width / 2 - discardRect.width / 2,
            y: seatRect.top + seatRect.height / 2 - discardRect.height / 2,
            width: discardRect.width,
            height: discardRect.height,
          },
          { x: discardRect.left, y: discardRect.top },
          {
            fromRotateX: -24,
            fromRotateY: 18,
            fromRotateZ: -12,
            toRotateX: 0,
            toRotateY: 0,
            toRotateZ: 0,
            startFaceDown: true,
            endFaceDown: false,
            scaleFrom: 0.76,
            scaleTo: 1,
          },
        );
      }
    }
  }, [launchFlight, player?.id, room, soundOn]);

  // Animate live opponent hand reorders and sort waves when liveMotions updates
  useEffect(() => {
    if (!room || room.lobby.status !== "playing") return;
    for (const [uid, motion] of Object.entries(liveMotions)) {
      if (uid === player?.id || !motion) continue;
      const prevSeq = seenMotionSeqRef.current.get(uid);
      if (prevSeq === motion.seq) continue;
      seenMotionSeqRef.current.set(uid, motion.seq);

      if (motion.kind === "reorder" && motion.from_idx !== motion.to_idx) {
        const fromEl = tableAreaRef.current?.querySelector<HTMLElement>(
          `[data-seat-user="${uid}"] [data-opp-card-index="${motion.from_idx}"]`,
        );
        const toEl = tableAreaRef.current?.querySelector<HTMLElement>(
          `[data-seat-user="${uid}"] [data-opp-card-index="${motion.to_idx}"]`,
        );
        if (fromEl && toEl) {
          const fr = fromEl.getBoundingClientRect();
          const tr = toEl.getBoundingClientRect();
          launchFlight(
            null,
            { x: fr.left, y: fr.top - 10, width: fr.width, height: fr.height },
            { x: tr.left, y: tr.top },
            {
              fromRotateX: -14,
              fromRotateY: motion.to_idx > motion.from_idx ? 16 : -16,
              fromRotateZ: motion.to_idx > motion.from_idx ? 8 : -8,
              toRotateX: 0,
              toRotateY: 0,
              toRotateZ: 0,
              startFaceDown: true,
              endFaceDown: true,
              scaleFrom: 1.15,
              scaleTo: 1,
              mini: true,
            },
          );
        }
        setOpponentMovingOrigin((prev) => ({ ...prev, [uid]: motion.from_idx }));
        setOpponentMovedSlot((prev) => ({ ...prev, [uid]: motion.to_idx }));
        const t = setTimeout(() => {
          oppTimersRef.current.delete(t);
          setOpponentMovingOrigin((prev) => {
            if (prev[uid] !== motion.from_idx) return prev;
            const next = { ...prev };
            delete next[uid];
            return next;
          });
          setOpponentMovedSlot((prev) => {
            if (prev[uid] !== motion.to_idx) return prev;
            const next = { ...prev };
            delete next[uid];
            return next;
          });
        }, 400);
        oppTimersRef.current.add(t);
      } else if (motion.kind === "sort") {
        setOpponentSorting((prev) => ({ ...prev, [uid]: true }));
        const t = setTimeout(() => {
          oppTimersRef.current.delete(t);
          setOpponentSorting((prev) => {
            if (!prev[uid]) return prev;
            const next = { ...prev };
            delete next[uid];
            return next;
          });
        }, 560);
        oppTimersRef.current.add(t);
      }
    }
  }, [launchFlight, liveMotions, player?.id, room]);

  const action = useCallback(
    async (
      name:
        | "start"
        | "initial_draw_pick"
        | "begin_after_draw"
        | "draw"
        | "pickup"
        | "discard"
        | "win"
        | "win_discard"
        | "next_round"
        | "new_match"
        | "leave"
        | "timeout"
        | "join",
      playerNameOverride?: string,
      cardOverride?: number,
    ) => {
      if (!player) return;
      const activeName = (playerNameOverride ?? player.name).trim();
      const chosenCard = cardOverride ?? selected;
      setBusy(true);
      try {
        const payload: Record<string, string | number | boolean> = {};
        if (
          chosenCard !== null &&
          (name === "discard" || name === "win" || name === "win_discard")
        ) {
          payload["card"] = chosenCard;
        }
        if (name === "join" && activeName) {
          payload["player_name"] = activeName;
        }
        await act({
          data: {
            action: name,
            room: roomId,
            player_id: player.id,
            player_secret: player.secret,
            ...(Object.keys(payload).length > 0 ? { payload } : {}),
          },
        });
        if (name === "leave") {
          if (
            room?.lobby.status === "playing" &&
            room.lobby.player_count > 1 &&
            !ownWaiting &&
            !ownEliminated
          ) {
            try {
              window.sessionStorage.setItem(
                "pife_return_grace_v1",
                JSON.stringify({
                  roomId,
                  roomName: room.lobby.name,
                  leftAt: Date.now(),
                }),
              );
            } catch {
              // Ignore storage failures
            }
            toast.info(
              `Você saiu da mesa. Volte em até ${LEAVE_RETURN_GRACE_SECONDS}s para continuar nesta rodada.`,
            );
          }
          query.removeQueries({ queryKey: ["room", roomId] });
          await query.invalidateQueries({ queryKey: ["lobbies"] });
          await navigate({ to: "/" });
        } else {
          await Promise.all([
            query.invalidateQueries({ queryKey: ["room", roomId] }),
            query.invalidateQueries({ queryKey: ["lobbies"] }),
          ]);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Não foi possível realizar a jogada.");
      } finally {
        setBusy(false);
      }
    },
    [act, navigate, ownEliminated, ownWaiting, player, query, room, roomId, selected],
  );

  async function handleJoinWithName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const clean = nameInput.trim();
    if (clean.length < 2) {
      toast.error("Digite um nome com pelo menos 2 caracteres.");
      return;
    }
    setName(clean);
    await action("join", clean);
  }

  const drawEnabled =
    myTurn &&
    room?.phase === "draw" &&
    room?.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut;

  const canPickupDiscard = Boolean(
    drawEnabled && room && room.top_discard !== null && room.last_discard_by !== player?.id,
  );

  const canReturnForSecondDraw = Boolean(
    myTurn &&
    room?.lobby.status === "playing" &&
    room.phase === "discard" &&
    room.first_turn_extra_draw &&
    room.last_drawn_card !== null &&
    room.last_drawn_card !== undefined,
  );

  const isSecondDrawTurn = Boolean(
    myTurn &&
    room?.lobby.status === "playing" &&
    room.phase === "draw" &&
    room.top_discard !== null &&
    room.last_discard_by === player?.id,
  );

  const canDiscard = Boolean(
    !busy &&
    myTurn &&
    room?.phase === "discard" &&
    room?.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut,
  );

  const readyToWin = Boolean(
    myTurn &&
    room &&
    room.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut &&
    canWinHand(hand, room.lobby.win_cards) &&
    (room.phase === "discard" || (room.phase === "draw" && room.lobby.win_cards === 9)),
  );

  const canStealWin = Boolean(
    !busy &&
    room &&
    room.lobby.status === "playing" &&
    room.phase === "draw" &&
    room.top_discard !== null &&
    room.last_discard_by !== player?.id &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut &&
    canWinWithDiscard(hand, room.top_discard, room.lobby.win_cards),
  );

  const canPressWin = Boolean(
    !busy &&
    room &&
    room.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut &&
    ((myTurn &&
      (room.phase === "discard" ||
        (room.phase === "draw" && room.lobby.win_cards === 9 && readyToWin))) ||
      canStealWin),
  );

  const isRoundEnd = room?.lobby.status === "playing" && room.phase === "round_end";
  const isInitialDraw = room?.lobby.status === "playing" && room.phase === "initial_draw";

  const initialDrawParticipants = room?.initial_draw_participants ?? [];
  const initialDrawPicks = room?.initial_draw_picks ?? {};
  const initialDrawPrevPicks = room?.initial_draw_prev_picks ?? {};
  const initialDrawRound = room?.initial_draw_round ?? 1;
  const initialDrawResolved = Boolean(isInitialDraw && room?.initial_draw_resolved_at);
  const canPickInitialCard = Boolean(
    isInitialDraw &&
    !initialDrawResolved &&
    !busy &&
    player &&
    initialDrawParticipants.includes(player.id) &&
    initialDrawPicks[player.id] === undefined,
  );

  // Audio feedback when initial draw cards flip or a draw winner is crowned
  const prevInitialPickCountRef = useRef(0);
  const prevInitialWinnerRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isInitialDraw || !room) {
      prevInitialPickCountRef.current = 0;
      prevInitialWinnerRef.current = null;
      return;
    }
    const pickCount = Object.keys(room.initial_draw_picks ?? {}).length;
    if (pickCount > prevInitialPickCountRef.current && soundOn) {
      playCardDrawSound();
    }
    prevInitialPickCountRef.current = pickCount;

    if (
      room.initial_draw_resolved_at &&
      room.initial_starter_id &&
      prevInitialWinnerRef.current !== room.initial_starter_id
    ) {
      prevInitialWinnerRef.current = room.initial_starter_id;
      if (soundOn) playShowdownWinSound();
    }
  }, [isInitialDraw, room, soundOn]);

  const presentMatchPlayers =
    room?.players.filter(
      (p) => !p.abandoned && !p.eliminated && !p.waiting_next_match && !p.left_at,
    ) ?? [];
  const graceOpponents =
    room?.players
      .filter(
        (p) =>
          p.user_id !== player?.id &&
          !p.abandoned &&
          !p.eliminated &&
          !p.waiting_next_match &&
          !p.waiting_next_round &&
          Boolean(p.left_at),
      )
      .map((p) => ({
        player: p,
        remaining: leaveReturnRemainingSeconds(p.left_at, nowMs) ?? 0,
      }))
      .filter((entry) => entry.remaining >= 0) ?? [];
  const opponentReturnSeconds =
    graceOpponents.length > 0 ? Math.max(...graceOpponents.map((e) => e.remaining)) : null;
  const soleWaitingOpponentReturn = Boolean(
    room?.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting &&
    presentMatchPlayers.length === 1 &&
    presentMatchPlayers[0]?.user_id === player?.id &&
    graceOpponents.length > 0,
  );

  const turnSoundKey =
    myTurn &&
    room?.lobby.status === "playing" &&
    room.phase === "draw" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut
      ? `${room.round_number ?? 1}:${room.updated_at}`
      : null;
  const lastTurnSoundKey = useRef<string | null>(null);

  useEffect(() => {
    if (turnSoundKey && turnSoundKey !== lastTurnSoundKey.current) {
      lastTurnSoundKey.current = turnSoundKey;
      if (soundOn) playMyTurnAlert();
      showTurnAlert({
        kind: "turn",
        title: `É a sua vez, ${ownName}!`,
        subtitle: `Sua jogada começou — compre do monte ou pegue a lixeira (${TURN_TIMEOUT_SECONDS}s).`,
      });
    } else if (!turnSoundKey) {
      lastTurnSoundKey.current = null;
      if (!myTurn) {
        setTurnAlert((curr) => (curr?.kind === "turn" ? null : curr));
      }
    }
  }, [myTurn, ownName, showTurnAlert, soundOn, turnSoundKey]);

  const stealSoundKey =
    canStealWin && !myTurn && room ? `${room.round_number ?? 1}:${room.top_discard}` : null;
  const lastStealSoundKey = useRef<string | null>(null);

  useEffect(() => {
    if (stealSoundKey && stealSoundKey !== lastStealSoundKey.current) {
      lastStealSoundKey.current = stealSoundKey;
      if (soundOn) playTurnChime(true);
      showTurnAlert({
        kind: "steal",
        title: `${ownName}, bata com a lixeira!`,
        subtitle: "A carta descartada fecha seu jogo — clique em Bater com lixeira para vencer.",
      });
    } else if (!stealSoundKey) {
      lastStealSoundKey.current = null;
      setTurnAlert((curr) => (curr?.kind === "steal" ? null : curr));
    }
  }, [ownName, showTurnAlert, soundOn, stealSoundKey]);

  const countdownTickKey =
    myTurn &&
    !soleWaitingOpponentReturn &&
    room?.lobby.status === "playing" &&
    room.phase !== "round_end" &&
    room.phase !== "initial_draw" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownSittingOut &&
    seconds >= 1 &&
    seconds <= TURN_WARNING_SECONDS
      ? `${room.updated_at}:${seconds}`
      : null;
  const lastCountdownTickKey = useRef<string | null>(null);

  useEffect(() => {
    if (countdownTickKey && countdownTickKey !== lastCountdownTickKey.current) {
      lastCountdownTickKey.current = countdownTickKey;
      if (soundOn) playCountdownTick(seconds);
    } else if (!countdownTickKey) {
      lastCountdownTickKey.current = null;
    }
  }, [countdownTickKey, seconds, soundOn]);

  const autoTimeoutKey =
    !soleWaitingOpponentReturn &&
    room?.lobby.status === "playing" &&
    room.phase !== "round_end" &&
    room.phase !== "initial_draw" &&
    seconds === 0
      ? `${room.updated_at}:${room.turn_id}`
      : null;

  useEffect(() => {
    if (!autoTimeoutKey || !player) return;
    let cancelled = false;
    const trigger = () => {
      if (cancelled) return;
      void query.invalidateQueries({ queryKey: ["room", roomId] });
    };
    // Server-side pife_sync_room executes the 30s timeout atomically; keep polling every 1s while at 0s
    const initial = setTimeout(trigger, 350);
    const interval = setInterval(trigger, 1000);
    return () => {
      cancelled = true;
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [autoTimeoutKey, player, query, roomId]);

  const tableSeats = room
    ? buildOrderedTableSeats(room.players, room.lobby.capacity, room.lobby.status, player?.id)
    : [];

  const getHandTargetPoint = useCallback((clientX?: number) => {
    const handEl = handAreaRef.current;
    if (!handEl) return { x: window.innerWidth / 2 - 30, y: window.innerHeight - 130, index: null };
    const cardEls = Array.from(handEl.querySelectorAll<HTMLElement>("[data-card-id]"));
    const handRect = handEl.getBoundingClientRect();
    if (cardEls.length === 0) {
      return {
        x: handRect.left + handRect.width / 2 - 30,
        y: handRect.top + 18,
        index: 0,
      };
    }
    if (clientX === undefined) {
      const last = cardEls[cardEls.length - 1]!.getBoundingClientRect();
      return { x: last.right - last.width * 0.4, y: last.top, index: cardEls.length };
    }
    let index = cardEls.length;
    for (let i = 0; i < cardEls.length; i++) {
      const rect = cardEls[i]!.getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) {
        index = i;
        break;
      }
    }
    const refRect = cardEls[Math.min(index, cardEls.length - 1)]!.getBoundingClientRect();
    return {
      x: index === cardEls.length ? refRect.right - refRect.width * 0.45 : refRect.left,
      y: refRect.top,
      index,
    };
  }, []);

  const triggerAnimatedDraw = useCallback(() => {
    if (!drawEnabled || busy) return;
    if (soundOn) playCardDrawSound();
    const deckRect = deckPileRef.current?.getBoundingClientRect();
    if (deckRect) {
      const target = getHandTargetPoint();
      launchFlight(
        null,
        { x: deckRect.left, y: deckRect.top, width: deckRect.width, height: deckRect.height },
        { x: target.x, y: target.y },
        {
          fromRotateX: 24,
          fromRotateY: -22,
          fromRotateZ: -8,
          toRotateX: -10,
          toRotateY: 14,
          toRotateZ: 0,
          startFaceDown: true,
          endFaceDown: true,
          scaleFrom: 1.04,
          scaleTo: 1,
        },
      );
    }
    void action("draw");
  }, [action, busy, drawEnabled, getHandTargetPoint, launchFlight, soundOn]);

  const triggerAnimatedPickup = useCallback(() => {
    if (busy || room?.top_discard === null || room?.top_discard === undefined) return;
    const discardRect = discardPileRef.current?.getBoundingClientRect();
    if (canPickupDiscard) {
      if (soundOn) playCardDrawSound();
      if (discardRect) {
        const target = getHandTargetPoint();
        launchFlight(
          room.top_discard,
          {
            x: discardRect.left,
            y: discardRect.top,
            width: discardRect.width,
            height: discardRect.height,
          },
          { x: target.x, y: target.y },
          {
            fromRotateX: 22,
            fromRotateY: 18,
            fromRotateZ: 8,
            toRotateX: 0,
            toRotateY: 0,
            toRotateZ: 0,
            startFaceDown: false,
            endFaceDown: false,
            scaleFrom: 1.08,
            scaleTo: 1,
          },
        );
      }
      void action("pickup");
    } else if (canStealWin) {
      if (soundOn) playCardDrawSound();
      if (discardRect) {
        const target = getHandTargetPoint();
        launchFlight(
          room.top_discard,
          {
            x: discardRect.left,
            y: discardRect.top,
            width: discardRect.width,
            height: discardRect.height,
          },
          { x: target.x, y: target.y },
          {
            fromRotateX: 28,
            fromRotateY: 22,
            fromRotateZ: 10,
            toRotateX: 0,
            toRotateY: 0,
            toRotateZ: 0,
            startFaceDown: false,
            endFaceDown: false,
            scaleFrom: 1.12,
            scaleTo: 1,
          },
        );
      }
      void action("win_discard");
    }
  }, [
    action,
    busy,
    canPickupDiscard,
    canStealWin,
    getHandTargetPoint,
    launchFlight,
    room?.top_discard,
    soundOn,
  ]);

  const triggerAnimatedDiscard = useCallback(
    (cardId: number) => {
      if (!canDiscard) return;
      if (soundOn) playCardDiscardSound();
      const discardRect = discardPileRef.current?.getBoundingClientRect();
      const cardEl = handAreaRef.current?.querySelector<HTMLElement>(`[data-card-id="${cardId}"]`);
      if (discardRect && cardEl) {
        const r = cardEl.getBoundingClientRect();
        launchFlight(
          cardId,
          { x: r.left, y: r.top, width: r.width, height: r.height },
          { x: discardRect.left, y: discardRect.top },
          {
            fromRotateX: 28,
            fromRotateY: -16,
            fromRotateZ: -6,
            toRotateX: 0,
            toRotateY: 0,
            toRotateZ: 0,
            startFaceDown: false,
            endFaceDown: false,
            scaleFrom: 1.08,
            scaleTo: 1,
          },
        );
      }
      void action("discard", undefined, cardId);
    },
    [action, canDiscard, launchFlight, soundOn],
  );

  function startCardDrag(
    e: ReactPointerEvent<HTMLElement>,
    source: "hand" | "deck" | "discard",
    cardId: number | null,
  ) {
    if (e.button !== 0 || busy) return;
    if (source === "deck" && !drawEnabled) return;
    if (source === "discard" && !drawEnabled && !canStealWin) return;
    const pileCardEl =
      source === "deck"
        ? deckPileRef.current?.querySelector<HTMLElement>(".playing-card")
        : source === "discard"
          ? discardPileRef.current?.querySelector<HTMLElement>(".playing-card")
          : null;
    const rect = (pileCardEl ?? e.currentTarget).getBoundingClientRect();
    const rawOffsetX = e.clientX - rect.left;
    const rawOffsetY = e.clientY - rect.top;
    const offsetX = rawOffsetX >= 0 && rawOffsetX <= rect.width ? rawOffsetX : rect.width / 2;
    const offsetY = rawOffsetY >= 0 && rawOffsetY <= rect.height ? rawOffsetY : rect.height / 2;
    const startIdx = source === "hand" && cardId !== null ? Math.max(0, hand.indexOf(cardId)) : 0;
    setDragState({
      source,
      cardId,
      dragStartIdx: startIdx,
      dragCurrentIdx: startIdx,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      offsetX,
      offsetY,
      width: rect.width,
      height: rect.height,
      tilt: 0,
      tiltX: 0,
      tiltY: 0,
      active: false,
      overZone: "none",
    });
  }

  const dragActiveRef = useRef<DragState | null>(null);
  dragActiveRef.current = dragState;
  const isDragging = dragState !== null;

  useEffect(() => {
    if (!isDragging) return;

    const isInside = (el: HTMLElement | null, x: number, y: number, pad = 16) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    };

    const handleMove = (e: PointerEvent) => {
      const curr = dragActiveRef.current;
      if (!curr) return;
      const dist = Math.hypot(e.clientX - curr.startX, e.clientY - curr.startY);
      const active = curr.active || dist > 8;
      if (!active) return;

      const dx = e.clientX - curr.x;
      const dy = e.clientY - curr.y;
      const tilt = Math.max(-16, Math.min(16, curr.tilt * 0.62 + dx * 0.48));
      const tiltY = Math.max(-28, Math.min(28, curr.tiltY * 0.62 + dx * 0.95));
      const tiltX = Math.max(-24, Math.min(24, curr.tiltX * 0.62 - dy * 0.85));

      let overZone: "none" | "table" | "hand" = "none";
      let nextIdx = curr.dragCurrentIdx;
      if (curr.source === "hand") {
        const pullingTowardTable =
          isInside(discardPileRef.current, e.clientX, e.clientY, 36) ||
          isInside(tableAreaRef.current, e.clientX, e.clientY, 8);
        if (canDiscard && pullingTowardTable) {
          overZone = "table";
          emitHandMotion("drag_table", nextIdx, nextIdx, curr.overZone !== "table");
        } else if (pullingTowardTable) {
          emitHandMotion("drag_table", nextIdx, nextIdx, curr.overZone !== "table");
        } else if (isInside(handAreaRef.current, e.clientX, e.clientY, 24)) {
          overZone = "hand";
          if (curr.cardId !== null && handAreaRef.current) {
            const cardEls = Array.from(
              handAreaRef.current.querySelectorAll<HTMLElement>("[data-card-id]"),
            );
            let targetIndex = -1;
            for (let i = 0; i < cardEls.length; i++) {
              const rect = cardEls[i]!.getBoundingClientRect();
              if (e.clientX >= rect.left && e.clientX <= rect.right) {
                targetIndex = i;
                break;
              }
            }
            if (targetIndex !== -1 && targetIndex !== nextIdx) {
              nextIdx = targetIndex;
              const draggedId = curr.cardId;
              setHand((prev) => {
                const fromIdx = prev.indexOf(draggedId);
                if (fromIdx === -1 || fromIdx === targetIndex) return prev;
                const next = [...prev];
                next.splice(fromIdx, 1);
                next.splice(targetIndex, 0, draggedId);
                return next;
              });
              emitHandMotion("drag_hand", curr.dragStartIdx, targetIndex, false);
            } else {
              emitHandMotion("drag_hand", curr.dragStartIdx, nextIdx, false);
            }
          }
        } else {
          emitHandMotion("drag_hand", curr.dragStartIdx, nextIdx, false);
        }
      } else {
        const pulledDown = e.clientY - curr.startY > 55;
        if (isInside(handAreaRef.current, e.clientX, e.clientY, 32) || pulledDown) {
          overZone = "hand";
        }
      }

      setDragState({
        ...curr,
        dragCurrentIdx: nextIdx,
        x: e.clientX,
        y: e.clientY,
        tilt,
        tiltX,
        tiltY,
        active: true,
        overZone,
      });
    };

    const handleUp = (e: PointerEvent) => {
      const curr = dragActiveRef.current;
      setDragState(null);
      if (!curr || !curr.active) return;

      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);

      const releaseX = e.clientX - curr.offsetX;
      const releaseY = e.clientY - curr.offsetY;

      if (curr.source === "hand" && curr.cardId !== null) {
        if (curr.overZone === "table" && canDiscard) {
          if (soundOn) playCardDiscardSound();
          const discardRect = discardPileRef.current?.getBoundingClientRect();
          if (discardRect) {
            launchFlight(
              curr.cardId,
              { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
              { x: discardRect.left, y: discardRect.top },
              {
                fromRotateX: curr.tiltX + 18,
                fromRotateY: curr.tiltY,
                fromRotateZ: curr.tilt,
                toRotateX: 0,
                toRotateY: 0,
                toRotateZ: 0,
                startFaceDown: false,
                endFaceDown: false,
                scaleFrom: 1.08,
                scaleTo: 1,
              },
            );
          }
          void action("discard", undefined, curr.cardId);
        } else {
          if (curr.dragStartIdx !== curr.dragCurrentIdx) {
            emitHandMotion("reorder", curr.dragStartIdx, curr.dragCurrentIdx, true);
            idleMotionTimerRef.current = setTimeout(() => {
              emitHandMotion("idle", undefined, undefined, true);
            }, 1100);
          } else {
            emitHandMotion("idle", undefined, undefined, true);
          }
          // Snap-back 3D flight to its slot in hand
          const slotEl = handAreaRef.current?.querySelector<HTMLElement>(
            `[data-card-id="${curr.cardId}"]`,
          );
          if (slotEl) {
            const slotRect = slotEl.getBoundingClientRect();
            launchFlight(
              curr.cardId,
              { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
              { x: slotRect.left, y: slotRect.top },
              {
                fromRotateX: curr.tiltX,
                fromRotateY: curr.tiltY,
                fromRotateZ: curr.tilt,
                toRotateX: 0,
                toRotateY: 0,
                toRotateZ: 0,
                startFaceDown: false,
                endFaceDown: false,
                scaleFrom: 1.06,
                scaleTo: 1,
              },
            );
          }
        }
      } else if (curr.source === "deck" || curr.source === "discard") {
        if (curr.overZone === "hand") {
          if (soundOn) playCardDrawSound();
          const target = getHandTargetPoint(e.clientX);
          pendingInsertIndexRef.current = target.index;
          launchFlight(
            curr.cardId,
            { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
            { x: target.x, y: target.y },
            {
              fromRotateX: curr.tiltX + 14,
              fromRotateY: curr.tiltY,
              fromRotateZ: curr.tilt,
              toRotateX: 0,
              toRotateY: 0,
              toRotateZ: 0,
              startFaceDown: curr.source === "deck",
              endFaceDown: curr.source === "deck",
              scaleFrom: 1.08,
              scaleTo: 1,
            },
          );
          if (curr.source === "deck") {
            void action("draw");
          } else if (drawEnabled) {
            void action("pickup");
          } else if (canStealWin) {
            void action("win_discard");
          }
        } else {
          // Cancelled drag: glide smoothly back in 3D to deck/discard pile
          const originEl = curr.source === "deck" ? deckPileRef.current : discardPileRef.current;
          const originRect = originEl?.getBoundingClientRect();
          if (originRect) {
            launchFlight(
              curr.cardId,
              { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
              { x: originRect.left, y: originRect.top },
              {
                fromRotateX: curr.tiltX,
                fromRotateY: curr.tiltY,
                fromRotateZ: curr.tilt,
                toRotateX: 0,
                toRotateY: 0,
                toRotateZ: 0,
                startFaceDown: curr.source === "deck",
                endFaceDown: curr.source === "deck",
                scaleFrom: 1.06,
                scaleTo: 1,
              },
            );
          }
        }
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [
    isDragging,
    action,
    canDiscard,
    canStealWin,
    drawEnabled,
    emitHandMotion,
    getHandTargetPoint,
    launchFlight,
    soundOn,
  ]);

  return (
    <AppShell title="Mesa de Pife">
      <div className="section-heading game-header">
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            if (room && own && !own.abandoned) {
              void action("leave");
            } else {
              void navigate({ to: "/" });
            }
          }}
        >
          <ArrowLeft />
          Salão de jogos
        </Button>
        <div className="flex gap-3 items-center">
          <Button
            size="icon"
            variant="ghost"
            title={soundOn ? "Desativar som de turno" : "Ativar som de turno"}
            aria-label={soundOn ? "Desativar som de turno" : "Ativar som de turno"}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              setSoundEnabled(next);
              unlockTurnAudio();
              if (next) playMyTurnAlert();
            }}
          >
            {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </Button>
          <span className="text-xs text-muted-foreground flex items-center gap-2">
            {connected ? <Wifi size={13} /> : <WifiOff size={13} />}
            <span>{connected ? "Conectado" : "Reconectando…"}</span>
          </span>
          {room && (
            <Button
              variant="outline"
              onClick={() => setLeave(true)}
              disabled={busy || own?.abandoned}
            >
              <LogOut />
              Sair da sala
            </Button>
          )}
        </div>
      </div>

      {!ready ? (
        <div className="empty-state">Preparando a mesa…</div>
      ) : !hasName ? (
        <div className="empty-state max-w-md mx-auto">
          <UserRound size={30} />
          <h2 className="text-xl text-foreground mb-2">Seu lugar na mesa está esperando.</h2>
          <p className="text-xs mb-5">Digite seu nome para entrar na sala. Sem login nem senha.</p>
          <form onSubmit={handleJoinWithName} className="form-stack max-w-xs mx-auto text-left">
            <label className="field">
              Seu nome
              <Input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                minLength={2}
                maxLength={24}
                placeholder="Ex.: Matheus"
                autoFocus
                required
              />
            </label>
            <Button type="submit" disabled={busy}>
              {busy ? "Entrando…" : "Entrar na mesa"}
            </Button>
          </form>
        </div>
      ) : error ? (
        <div className="empty-state">
          <p className="mb-5">{error.message}</p>
          <Button onClick={() => action("join")} disabled={busy}>
            Entrar na sala
          </Button>
        </div>
      ) : isPending ? (
        <div className="empty-state">Preparando a mesa…</div>
      ) : (
        room && (
          <>
            <div className="flex items-start justify-between gap-5 flex-wrap">
              <div>
                <span className="eyebrow">
                  {room.lobby.private ? "MESA PRIVADA" : "MESA PÚBLICA"}
                </span>
                <h1 className="page-title mt-2">{room.lobby.name}</h1>
                <p className="text-xs text-muted-foreground">
                  {room.lobby.capacity} jogadores · Bater com {room.lobby.win_cards} cartas ·{" "}
                  {tokenFormat(matchTokens)} tokens na partida · -{tokenFormat(lossPenalty)} por
                  vitória do oponente
                </p>
              </div>
              <div className="wallet-chip">
                <Coins size={17} />
                {room.lobby.status === "waiting" ? (
                  <>
                    <strong>{tokenFormat(matchTokens)}</strong>
                    <span className="text-muted-foreground">tokens iniciais</span>
                  </>
                ) : (
                  <>
                    <strong>Rodada {roundNumber}</strong>
                    <span className="text-muted-foreground">
                      · -{tokenFormat(lossPenalty)}/vitória
                    </span>
                  </>
                )}
              </div>
            </div>

            {room.invite && (
              <div className="flex flex-wrap gap-3 items-center mt-5 text-xs text-muted-foreground">
                Convite: <strong className="text-foreground">{room.invite}</strong>
                <Button
                  size="icon"
                  variant="ghost"
                  title="Copiar convite"
                  aria-label="Copiar convite"
                  onClick={async () => {
                    await navigator.clipboard.writeText(room.invite ?? "");
                    toast.success("Convite copiado!");
                  }}
                >
                  <Copy />
                </Button>
              </div>
            )}

            {emptySeconds === 0 ? (
              <div className="empty-state mt-6">
                <Clock size={30} />
                <h2 className="text-xl text-foreground mb-2">Esta sala expirou.</h2>
                <p className="text-xs mb-5">
                  A sala ficou sem jogadores por mais de 1 minuto e foi encerrada.
                </p>
                <Button onClick={() => navigate({ to: "/" })}>
                  Voltar ao salão
                  <ArrowLeft />
                </Button>
              </div>
            ) : room.lobby.status === "finished" ? (
              <>
                <div className="winner-banner">
                  <Trophy className="mx-auto" size={42} />
                  <h2>
                    {room.winner_id === player?.id
                      ? "Você venceu a partida!"
                      : `${findName(room.winner_id)} venceu a partida!`}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Último jogador com tokens na mesa após {roundNumber}{" "}
                    {roundNumber === 1 ? "rodada" : "rodadas"}
                  </p>
                </div>
                {room.revealed.length > 0 && (
                  <div className="reveal">
                    {room.revealed.map((group, i) => (
                      <div key={i} className="reveal-group">
                        {group.map((id, j) => (
                          <PlayingCard
                            id={id}
                            key={id}
                            style={{ "--reveal-delay": `${(i * 3 + j) * 65}ms` } as CSSProperties}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-6 mt-8">
                  {room.players.map((p) => {
                    const waiting = Boolean(p.waiting_next_match);
                    const eliminated = Boolean(!waiting && (p.eliminated || p.points <= 0));
                    return (
                      <section key={p.user_id}>
                        <h3 className="text-xs text-muted-foreground text-center mb-3">
                          <strong className="text-foreground">
                            {playerDisplayName(p)}
                            {p.user_id === player?.id ? " (Você)" : ""}
                          </strong>
                          {waiting
                            ? " · Pronto para entrar na próxima partida"
                            : ` · ${tokenFormat(p.points)} tokens${
                                p.user_id === room.winner_id
                                  ? " · Campeão"
                                  : p.abandoned
                                    ? " · Saiu"
                                    : eliminated
                                      ? " · Desclassificado"
                                      : ""
                              }`}
                        </h3>
                        {p.hand.length > 0 && (
                          <div className="hand">
                            {p.hand.map((c) => (
                              <PlayingCard key={c} id={c} />
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
                <div className="flex flex-wrap justify-center gap-3 mt-7">
                  {canStartNewMatch && (
                    <Button disabled={busy} onClick={() => action("new_match")}>
                      <RotateCw size={15} />
                      {busy ? "Preparando…" : "Iniciar nova partida"}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (room && own && !own.abandoned) {
                        void action("leave");
                      } else {
                        void navigate({ to: "/" });
                      }
                    }}
                  >
                    Voltar ao salão
                    <ArrowLeft />
                  </Button>
                </div>
                {!canStartNewMatch &&
                  !own?.abandoned &&
                  room.players.filter((p) => !p.abandoned && !p.left_at).length >= 2 && (
                    <p className="text-xs text-muted-foreground text-center mt-3">
                      {waitingNextMatchCount > 0
                        ? "Aguardando o anfitrião iniciar a próxima partida com quem estava na fila…"
                        : "Aguardando o anfitrião iniciar uma nova partida…"}
                    </p>
                  )}
              </>
            ) : isRoundEnd ? (
              <>
                <div className="winner-banner">
                  <Trophy className="mx-auto" size={38} />
                  <h2>
                    {room.round_winner_id === player?.id
                      ? `Você bateu na rodada ${roundNumber}!`
                      : `${findName(room.round_winner_id)} bateu na rodada ${roundNumber}!`}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Cada oponente perdeu {tokenFormat(lossPenalty)}{" "}
                    {lossPenalty === 1 ? "token" : "tokens"}, transferidos para quem bateu.
                  </p>
                </div>

                {room.revealed.length > 0 && (
                  <div className="reveal">
                    {room.revealed.map((group, i) => (
                      <div key={i} className="reveal-group">
                        {group.map((id, j) => (
                          <PlayingCard
                            id={id}
                            key={id}
                            style={{ "--reveal-delay": `${(i * 3 + j) * 65}ms` } as CSSProperties}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                )}

                <div className="opponents my-6">
                  {room.players.map((p) => {
                    const waiting = Boolean(p.waiting_next_match);
                    const eliminated = Boolean(!waiting && (p.eliminated || p.points <= 0));
                    const isWinner = p.user_id === room.round_winner_id;
                    return (
                      <div
                        className={`player-slot ${isWinner ? "current" : ""} ${eliminated || p.abandoned || waiting ? "opacity-60" : ""}`}
                        key={p.user_id}
                      >
                        <span className="avatar">{playerInitials(playerDisplayName(p))}</span>
                        <p>
                          {playerDisplayName(p)}
                          {p.user_id === player?.id ? " (Você)" : ""}
                        </p>
                        <small>
                          {waiting
                            ? "Na fila · próxima partida"
                            : `${tokenFormat(p.points)} tokens${
                                isWinner
                                  ? " · Bateu"
                                  : p.abandoned
                                    ? " · Saiu"
                                    : eliminated
                                      ? " · Desclassificado"
                                      : ` · -${tokenFormat(lossPenalty)}`
                              }`}
                        </small>
                      </div>
                    );
                  })}
                </div>

                <div className="text-center mt-6">
                  {!own?.abandoned && !ownEliminated && !ownWaiting ? (
                    <Button disabled={busy} onClick={() => action("next_round")}>
                      <RotateCw size={15} />
                      {busy ? "Distribuindo…" : `Iniciar rodada ${roundNumber + 1}`}
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {ownWaiting
                        ? "Você está na fila e entrará na mesa quando esta partida terminar."
                        : "Aguardando os jogadores ativos iniciarem a próxima rodada…"}
                    </p>
                  )}
                </div>
              </>
            ) : isInitialDraw ? (
              <section className="initial-draw-stage" aria-label="Sorteio inicial">
                <div className="initial-draw-header">
                  <span className="eyebrow">
                    {initialDrawRound > 1
                      ? `SORTEIO INICIAL · DESEMPATE (RODADA ${initialDrawRound})`
                      : "SORTEIO INICIAL"}
                  </span>
                  <h2 className="initial-draw-title">Quem começa?</h2>
                  <p className="initial-draw-subtitle">
                    {initialDrawResolved && room.initial_starter_id
                      ? `Jogador ${findName(room.initial_starter_id)} retirou a maior carta e começará a partida!`
                      : initialDrawRound > 1
                        ? "Houve empate na maior carta! Somente os jogadores empatados retiram uma nova carta do monte."
                        : "Cada jogador retira a primeira carta do monte para definir quem começa a partida."}
                  </p>
                  <p className="initial-draw-rule-note">
                    Ordem:{" "}
                    <strong>
                      K &gt; Q &gt; J &gt; 10 &gt; 9 &gt; 8 &gt; 7 &gt; 6 &gt; 5 &gt; 4 &gt; 3 &gt;
                      2 &gt; A (1)
                    </strong>{" "}
                    · Naipes não desempatam
                  </p>
                </div>

                {initialDrawResolved && room.initial_starter_id && (
                  <div className="initial-draw-winner-banner">
                    <Trophy size={24} className="text-gold shrink-0" />
                    <div className="text-left">
                      <strong>
                        Jogador {findName(room.initial_starter_id)} retirou a maior carta e começará
                        a partida!
                      </strong>
                      <span>
                        Devolvendo as cartas, embaralhando as 104 cartas e distribuindo 9 para cada
                        jogador…
                      </span>
                    </div>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void action("begin_after_draw")}
                      className="shrink-0"
                    >
                      Começar agora
                    </Button>
                  </div>
                )}

                <div className="initial-draw-deck-area">
                  <div className="initial-draw-deck-pile">
                    <CardBack3D
                      stackDepth={4}
                      disabled={!canPickInitialCard}
                      ariaLabel="Retirar carta do monte para o sorteio"
                      onClick={() => {
                        if (!canPickInitialCard) return;
                        unlockTurnAudio();
                        void action("initial_draw_pick");
                      }}
                    />
                    <small className="text-[11px] text-muted-foreground tracking-wider uppercase mt-2">
                      Monte · {room.deck_count} cartas viradas
                    </small>
                  </div>

                  {!initialDrawResolved && (
                    <div className="initial-draw-action-box">
                      {canPickInitialCard ? (
                        <Button
                          size="lg"
                          disabled={busy}
                          onClick={() => {
                            unlockTurnAudio();
                            void action("initial_draw_pick");
                          }}
                          className="h-11 px-6 gap-2"
                        >
                          <ArrowDownToLine size={16} />
                          {busy
                            ? "Retirando…"
                            : initialDrawRound > 1
                              ? "Retirar carta (Desempate)"
                              : "Retirar carta"}
                        </Button>
                      ) : player && initialDrawPicks[player.id] !== undefined ? (
                        <p className="text-xs text-primary font-medium">
                          Carta retirada! Aguardando os demais jogadores retirarem…
                        </p>
                      ) : player &&
                        initialDrawRound > 1 &&
                        !initialDrawParticipants.includes(player.id) ? (
                        <p className="text-xs text-muted-foreground">
                          Aguardando o desempate entre os jogadores empatados…
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Aguardando os jogadores confirmados retirarem suas cartas…
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div
                  className="initial-draw-grid"
                  data-player-count={
                    room.players.filter((p) => !p.abandoned && !p.waiting_next_match).length
                  }
                >
                  {room.players
                    .filter((p) => !p.abandoned && !p.waiting_next_match)
                    .map((p) => {
                      const isSelf = p.user_id === player?.id;
                      const displayName = playerDisplayName(p);
                      const inCurrentRound = initialDrawParticipants.includes(p.user_id);
                      const currentCard = initialDrawPicks[p.user_id];
                      const prevCard = initialDrawPrevPicks[p.user_id];
                      const shownCard = currentCard !== undefined ? currentCard : prevCard;
                      const isWinner = initialDrawResolved && room.initial_starter_id === p.user_id;
                      const isTiedWaiting =
                        !initialDrawResolved &&
                        initialDrawRound > 1 &&
                        inCurrentRound &&
                        currentCard === undefined;
                      const hasPickedNow = currentCard !== undefined;

                      let statusLabel = "Aguardando";
                      let statusTone = "waiting";
                      if (isWinner) {
                        statusLabel = "Vencedor";
                        statusTone = "winner";
                      } else if (hasPickedNow) {
                        statusLabel = "Carta retirada";
                        statusTone = "picked";
                      } else if (isTiedWaiting) {
                        statusLabel = "Empatado";
                        statusTone = "tied";
                      } else if (initialDrawRound > 1 && !inCurrentRound) {
                        statusLabel = "Fora do desempate";
                        statusTone = "out";
                      }

                      return (
                        <div
                          key={p.user_id}
                          className={`initial-draw-player-card ${isWinner ? "is-winner" : ""} ${isTiedWaiting ? "is-tied" : ""} ${initialDrawRound > 1 && !inCurrentRound ? "opacity-65" : ""}`}
                        >
                          <div className="initial-draw-player-top">
                            <span className="avatar !w-9 !h-9 !text-xs">
                              {playerInitials(displayName)}
                            </span>
                            <div className="min-w-0 text-left">
                              <p className="text-sm font-semibold text-foreground truncate">
                                {isSelf ? `${displayName} (Você)` : displayName}
                              </p>
                              <span className={`initial-draw-status tone-${statusTone}`}>
                                {statusLabel}
                              </span>
                            </div>
                          </div>

                          <div className="initial-draw-card-slot">
                            {shownCard !== undefined ? (
                              <div
                                key={`${initialDrawRound}-${shownCard}`}
                                className={`initial-draw-revealed-card ${isWinner ? "is-winning-card" : ""}`}
                              >
                                <PlayingCard id={shownCard} interactive3d={false} />
                              </div>
                            ) : (
                              <div className="initial-draw-card-empty">
                                <span>{isTiedWaiting ? "Desempate" : "Aguardando"}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </section>
            ) : (
              <>
                <div className="table-stage">
                  <div
                    ref={tableAreaRef}
                    className={`table-area ${dragState?.active && dragState.source === "hand" && canDiscard ? "table-discard-ready" : ""} ${dragState?.active && dragState.overZone === "table" ? "table-discard-hover" : ""}`}
                  >
                    {tableSeats.map(({ seat, player: p, position }) => {
                      const waiting = Boolean(p?.waiting_next_match);
                      const waitingRound = Boolean(p?.waiting_next_round);
                      const awaySecs = leaveReturnRemainingSeconds(p?.left_at, nowMs);
                      const awayGrace = awaySecs !== null && awaySecs > 0;
                      const eliminated = Boolean(p && !waiting && (p.eliminated || p.points <= 0));
                      const isSelf = Boolean(p && p.user_id === player?.id);
                      const isCurrent = Boolean(
                        p && room.lobby.status === "playing" && p.user_id === room.turn_id,
                      );
                      const displayName = p ? playerDisplayName(p) : "Lugar livre";
                      return (
                        <div
                          className={`table-seat ${isCurrent ? "current" : ""} ${isSelf ? "self" : ""} ${!p ? "empty" : ""} ${p && (eliminated || p.abandoned || waiting || waitingRound || awayGrace) ? "opacity-60" : ""}`}
                          style={{ left: `${position.left}%`, top: `${position.top}%` }}
                          data-seat-user={p?.user_id}
                          key={p ? p.user_id : `empty-${seat}`}
                        >
                          <span className="avatar">
                            {p ? playerInitials(displayName) : <Users size={15} />}
                          </span>
                          <p title={displayName}>
                            {p ? (isSelf ? `${displayName} (Você)` : displayName) : "Lugar livre"}
                          </p>
                          <small>
                            {p
                              ? awayGrace
                                ? `Saiu · volta em ${awaySecs}s`
                                : waitingRound
                                  ? `${tokenFormat(p.points)} tokens · Próx. rodada`
                                  : waiting
                                    ? "Na fila"
                                    : `${tokenFormat(p.points)} tokens${
                                        p.abandoned
                                          ? " · Saiu"
                                          : eliminated
                                            ? " · Desclassificado"
                                            : ""
                                      }`
                              : "Aguardando…"}
                          </small>
                          {p &&
                            room.lobby.status === "playing" &&
                            !eliminated &&
                            !p.abandoned &&
                            !waiting &&
                            !waitingRound && (
                              <>
                                <span className="table-seat-cards">{p.card_count} cartas</span>
                                {!isSelf &&
                                  p.card_count > 0 &&
                                  (() => {
                                    const motion = liveMotions[p.user_id] ?? p.hand_motion ?? null;
                                    const dx = 50 - position.left;
                                    const dy = 50 - position.top;
                                    const mag = Math.hypot(dx, dy) || 1;
                                    const pullX = Math.round((dx / mag) * 34);
                                    const pullY = Math.round((dy / mag) * 30);
                                    const count = Math.min(10, p.card_count);
                                    const mid = (count - 1) / 2;
                                    const movingOriginIdx = opponentMovingOrigin[p.user_id];
                                    const movedIdx = opponentMovedSlot[p.user_id];
                                    const isSorting = Boolean(opponentSorting[p.user_id]);
                                    return (
                                      <div className="opponent-hand-dock">
                                        <div
                                          className={`opponent-hand-fan ${isSorting ? "is-sorting" : ""}`}
                                          aria-label={`${p.card_count} cartas viradas de ${displayName}`}
                                        >
                                          {Array.from({ length: count }, (_, cardIdx) => {
                                            const offset = cardIdx - mid;
                                            const angle = offset * 2.2;
                                            const arc = Math.abs(offset) * 0.6;
                                            const activeIdx = motion?.to_idx ?? motion?.from_idx;
                                            const isPullingTable =
                                              motion?.kind === "drag_table" &&
                                              activeIdx === cardIdx;
                                            const isHoldingHand =
                                              motion?.kind === "drag_hand" && activeIdx === cardIdx;
                                            const isOrigin = movingOriginIdx === cardIdx;
                                            const isMovedTarget = movedIdx === cardIdx;
                                            return (
                                              <span
                                                key={cardIdx}
                                                data-opp-card-index={cardIdx}
                                                className={`opponent-mini-card ${
                                                  isPullingTable
                                                    ? "is-dragging-table"
                                                    : isHoldingHand
                                                      ? "is-dragging-hand"
                                                      : ""
                                                } ${isOrigin ? "is-moving-origin" : ""} ${isMovedTarget ? "is-moved-target" : ""}`.trim()}
                                                style={
                                                  {
                                                    "--fan-angle": `${angle.toFixed(1)}deg`,
                                                    "--fan-arc": `${arc.toFixed(1)}px`,
                                                    "--pull-x": `${pullX}px`,
                                                    "--pull-y": `${pullY}px`,
                                                    "--opp-delay": `${cardIdx * 24}ms`,
                                                  } as CSSProperties
                                                }
                                              >
                                                <span className="opponent-mini-card-inner">♠</span>
                                              </span>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    );
                                  })()}
                              </>
                            )}
                        </div>
                      );
                    })}
                    <div className="table-center">
                      {room.lobby.status === "waiting" ? (
                        <div className="waiting-message">
                          <h2>Boas partidas começam com companhia.</h2>
                          <p>
                            {room.lobby.player_count}/{room.lobby.capacity} jogadores na mesa ·{" "}
                            {tokenFormat(matchTokens)} tokens iniciais (-{tokenFormat(lossPenalty)}{" "}
                            por vitória).
                          </p>
                          {emptySeconds !== null && emptySeconds > 0 && (
                            <p className="text-gold mt-3 flex items-center justify-center gap-1.5">
                              <Clock size={13} />
                              Sala vazia · será removida em {emptySeconds}s
                            </p>
                          )}
                          {isHost ? (
                            <>
                              <Button
                                className="mt-5"
                                disabled={busy || room.lobby.player_count < 2}
                                onClick={() => action("start")}
                              >
                                {room.lobby.player_count < 2
                                  ? "Aguardando pelo menos 2 jogadores"
                                  : "Iniciar partida"}
                                <ArrowRightIcon />
                              </Button>
                              {room.lobby.player_count >= 2 &&
                                room.lobby.player_count < room.lobby.capacity && (
                                  <p className="mt-3 text-xs text-muted-foreground">
                                    Você já pode iniciar agora — quem entrar depois aguarda a
                                    partida terminar para entrar na mesa.
                                  </p>
                                )}
                            </>
                          ) : (
                            <p className="mt-5">O anfitrião vai iniciar a rodada.</p>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="deck-area">
                            <div className="deck-pile">
                              {drawEnabled && !busy && !dragState?.active && (
                                <button
                                  type="button"
                                  className="pile-action-btn"
                                  onPointerDown={(e) => startCardDrag(e, "deck", null)}
                                  onClick={() => {
                                    if (suppressClickRef.current) return;
                                    triggerAnimatedDraw();
                                  }}
                                >
                                  <ArrowDownToLine size={13} />
                                  Puxar
                                </button>
                              )}
                              <div ref={deckPileRef} className="pile-slot">
                                <CardBack3D
                                  stackDepth={
                                    room.deck_count > 30
                                      ? 3
                                      : room.deck_count > 12
                                        ? 2
                                        : room.deck_count > 1
                                          ? 1
                                          : 0
                                  }
                                  className={`${drawEnabled ? "card-draggable" : ""} ${dragState?.active && dragState.source === "deck" ? "card-drag-origin" : ""}`}
                                  ariaLabel="Comprar do monte"
                                  disabled={!drawEnabled || busy}
                                  onPointerDown={(e) => startCardDrag(e, "deck", null)}
                                  onClick={() => {
                                    if (suppressClickRef.current) return;
                                    triggerAnimatedDraw();
                                  }}
                                />
                              </div>
                              <small>MONTE · {room.deck_count} cartas</small>
                            </div>
                            <div className="deck-pile">
                              {(canPickupDiscard || canStealWin) &&
                                !busy &&
                                room.top_discard !== null &&
                                !dragState?.active && (
                                  <button
                                    type="button"
                                    className={`pile-action-btn ${!canPickupDiscard && canStealWin ? "is-steal" : ""}`}
                                    onPointerDown={(e) =>
                                      startCardDrag(e, "discard", room.top_discard)
                                    }
                                    onClick={() => {
                                      if (suppressClickRef.current) return;
                                      triggerAnimatedPickup();
                                    }}
                                  >
                                    {!canPickupDiscard && canStealWin ? (
                                      <>
                                        <Trophy size={13} />
                                        Bater
                                      </>
                                    ) : (
                                      <>
                                        <ArrowDownToLine size={13} />
                                        Pegar
                                      </>
                                    )}
                                  </button>
                                )}
                              <div
                                ref={discardPileRef}
                                className={`pile-slot ${dragState?.active && dragState.source === "hand" && canDiscard ? "discard-drop-hint" : ""} ${dragState?.active && dragState.overZone === "table" ? "discard-drop-active" : ""}`}
                              >
                                {room.top_discard !== null ? (
                                  <div className="card-3d-stack">
                                    <span className="card-stack-layer layer-1" aria-hidden="true" />
                                    <PlayingCard
                                      key={`${room.top_discard}-${discardLandedKey}`}
                                      id={room.top_discard}
                                      className={`${canPickupDiscard || canStealWin ? "card-draggable" : ""} ${dragState?.active && dragState.source === "discard" ? "card-drag-origin" : ""} ${discardLandedKey > 0 ? "card-discard-landed" : ""}`}
                                      onPointerDown={(e) => {
                                        if (!canPickupDiscard && !canStealWin) return;
                                        startCardDrag(e, "discard", room.top_discard);
                                      }}
                                      onClick={() => {
                                        if (suppressClickRef.current) return;
                                        if (!canPickupDiscard && !canStealWin) return;
                                        triggerAnimatedPickup();
                                      }}
                                    />
                                  </div>
                                ) : (
                                  <div className="discard-empty-slot" aria-label="Lixeira vazia">
                                    <span>Vazia</span>
                                  </div>
                                )}
                              </div>
                              <small>
                                {dragState?.active && dragState.overZone === "table"
                                  ? "SOLTE PARA DESCARTAR"
                                  : "LIXEIRA"}
                              </small>
                            </div>
                          </div>
                          <div className="game-pot">
                            <Coins size={13} className="inline mr-2" />
                            Rodada {roundNumber} · -{tokenFormat(lossPenalty)}{" "}
                            {lossPenalty === 1 ? "token" : "tokens"} por vitória do oponente
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                {room.lobby.status === "playing" && (
                  <>
                    <div
                      className={`turn-banner ${
                        !soleWaitingOpponentReturn &&
                        myTurn &&
                        !own?.abandoned &&
                        !ownEliminated &&
                        !ownSittingOut &&
                        seconds > 0 &&
                        seconds <= TURN_CRITICAL_SECONDS
                          ? "is-time-critical"
                          : !soleWaitingOpponentReturn &&
                              myTurn &&
                              !own?.abandoned &&
                              !ownEliminated &&
                              !ownSittingOut
                            ? "is-my-turn"
                            : !soleWaitingOpponentReturn && canStealWin
                              ? "is-urgent"
                              : ""
                      }`}
                      role="status"
                      aria-live="polite"
                    >
                      <div className="turn-banner-main">
                        <span className="turn-banner-avatar" aria-hidden="true">
                          {myTurn &&
                          !own?.abandoned &&
                          !ownEliminated &&
                          !ownSittingOut &&
                          seconds > 0 &&
                          seconds <= TURN_CRITICAL_SECONDS ? (
                            <BellRing size={20} />
                          ) : canStealWin ? (
                            <Sparkles size={20} />
                          ) : myTurn && !own?.abandoned && !ownEliminated && !ownSittingOut ? (
                            <BellRing size={20} />
                          ) : (
                            playerInitials(activePlayerName)
                          )}
                        </span>
                        <div className="turn-banner-copy">
                          <span className="turn-banner-badge">
                            {own?.abandoned
                              ? "Partida abandonada"
                              : ownWaiting
                                ? "Fila de espera"
                                : ownWaitingRound
                                  ? "Próxima rodada"
                                  : ownEliminated
                                    ? "Desclassificado"
                                    : soleWaitingOpponentReturn
                                      ? "Oponente ausente"
                                      : myTurn && seconds > 0 && seconds <= TURN_CRITICAL_SECONDS
                                        ? `Tempo acabando! (${seconds}s)`
                                        : canStealWin && !myTurn
                                          ? "Bata com a lixeira"
                                          : myTurn
                                            ? "É a sua vez"
                                            : "Jogando agora"}
                          </span>
                          <h2 className="turn-banner-title">
                            {own?.abandoned
                              ? `${ownName}, você saiu desta partida.`
                              : ownWaiting
                                ? `${ownName}, você está na fila da próxima partida.`
                                : ownWaitingRound
                                  ? `${ownName}, você saiu desta rodada.`
                                  : ownEliminated
                                    ? `${ownName}, você foi desclassificado!`
                                    : soleWaitingOpponentReturn
                                      ? "Aguardando retorno do oponente…"
                                      : canStealWin && !myTurn
                                        ? `${ownName}, a lixeira fecha o seu jogo!`
                                        : myTurn
                                          ? room.phase === "draw"
                                            ? `${ownName}, é a sua vez de jogar!`
                                            : `${ownName}, é a sua vez — faça seu descarte!`
                                          : `É a vez de ${activePlayerName} jogar!`}
                          </h2>
                          <p className="turn-banner-subtitle">
                            {own?.abandoned
                              ? "Você pode voltar ao salão para escolher outra mesa."
                              : ownWaiting
                                ? `Partida em andamento · ${activePlayerName} está jogando agora. Você entra automaticamente na próxima.`
                                : ownWaitingRound
                                  ? `Você passou de ${LEAVE_RETURN_GRACE_SECONDS}s fora e entrará automaticamente quando começar a próxima rodada.`
                                  : ownEliminated
                                    ? `Seus tokens chegaram a 0 · ${activePlayerName} está jogando agora. Você pode acompanhar ou sair da sala.`
                                    : soleWaitingOpponentReturn
                                      ? `Se o oponente não voltar em ${opponentReturnSeconds ?? 0}s, você vence a partida automaticamente.`
                                      : canStealWin && !myTurn
                                        ? 'Clique em "Bater com lixeira" agora para furar a fila e vencer a rodada.'
                                        : myTurn
                                          ? room.phase === "draw"
                                            ? isSecondDrawTurn
                                              ? "Você devolveu a 1ª carta — agora puxe sua 2ª carta do monte!"
                                              : "Clique em Puxar sobre o monte ou arraste uma carta para sua mão."
                                            : canReturnForSecondDraw
                                              ? "1ª jogada: devolva a mesma carta que puxou para ter direito a uma 2ª puxada do monte (ou descarte outra para passar a vez)."
                                              : "Clique em uma carta para descartar, arraste para a mesa ou clique em Bater."
                                          : room.phase === "draw"
                                            ? `${activePlayerName} está escolhendo entre comprar do monte ou pegar a lixeira.`
                                            : `${activePlayerName} comprou uma carta e está escolhendo qual descartar.`}
                          </p>
                        </div>
                      </div>
                      {ownEliminated ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void action("leave")}
                        >
                          <LogOut size={14} />
                          Sair da sala
                        </Button>
                      ) : (
                        <span
                          className={`turn-timer-pill ${
                            soleWaitingOpponentReturn
                              ? "is-warning"
                              : seconds <= TURN_CRITICAL_SECONDS
                                ? "is-critical"
                                : seconds <= TURN_WARNING_SECONDS
                                  ? "is-warning"
                                  : ""
                          }`}
                        >
                          <Clock size={15} />
                          {soleWaitingOpponentReturn ? (opponentReturnSeconds ?? 0) : seconds}s
                        </span>
                      )}
                    </div>
                    {!ownEliminated && !ownSittingOut && (
                      <>
                        <div
                          ref={handAreaRef}
                          className={`hand ${hand.length >= 10 ? "is-ten-cards" : ""} ${dragState?.active && dragState.source !== "hand" ? "hand-drop-hint" : ""} ${dragState?.active && dragState.source !== "hand" && dragState.overZone === "hand" ? "hand-drop-active" : ""}`}
                          aria-label="Suas cartas"
                        >
                          {hand.map((c, idx) => {
                            const isDragged =
                              dragState?.active &&
                              dragState.source === "hand" &&
                              dragState.cardId === c;
                            const isSelected = selected === c && !isDragged;
                            const showDiscardAbove = canDiscard && isSelected && !dragState?.active;
                            const edgeAlign =
                              idx === 0
                                ? "align-left"
                                : idx === hand.length - 1
                                  ? "align-right"
                                  : "";
                            return (
                              <div
                                key={c}
                                className={`hand-card-slot ${isSelected ? "is-selected" : ""}`}
                              >
                                {showDiscardAbove && (
                                  <button
                                    type="button"
                                    className={`card-discard-pill ${edgeAlign}`.trim()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      triggerAnimatedDiscard(c);
                                    }}
                                  >
                                    <ArrowUpFromLine size={12} />
                                    {canReturnForSecondDraw && room.last_drawn_card === c
                                      ? "Devolver (2ª puxada)"
                                      : "Descartar"}
                                  </button>
                                )}
                                <PlayingCard
                                  id={c}
                                  selected={isSelected}
                                  style={
                                    {
                                      "--deal-delay": `${idx * 45}ms`,
                                      "--sort-delay": `${idx * 28}ms`,
                                    } as CSSProperties
                                  }
                                  className={`card-draggable ${isDragged ? "card-dragging-slot" : ""} ${justArrivedCard === c ? "card-just-arrived" : ""} ${dealingWave ? "card-dealing-3d" : ""} ${sortingWave ? "card-sorting-3d" : ""}`}
                                  onPointerDown={(e) => startCardDrag(e, "hand", c)}
                                  onClick={() => {
                                    if (suppressClickRef.current) return;
                                    setSelected(selected === c ? null : c);
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <div className="table-controls">
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setHand(orderCards(hand));
                              setSelected(null);
                              setSortingWave(true);
                              emitHandMotion("sort", 0, Math.max(0, hand.length - 1), true);
                              if (sortTimerRef.current) clearTimeout(sortTimerRef.current);
                              sortTimerRef.current = setTimeout(() => setSortingWave(false), 550);
                            }}
                          >
                            <Shuffle />
                            Organizar
                          </Button>
                          <Button
                            disabled={!canPressWin}
                            onClick={() =>
                              action(canStealWin && !readyToWin ? "win_discard" : "win")
                            }
                          >
                            <Trophy />
                            {canStealWin && !readyToWin ? "Bater com lixeira" : "Bater"}
                          </Button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )
      )}

      {turnAlert && (
        <button
          type="button"
          className={`my-turn-alert ${turnAlert.kind === "steal" ? "is-steal" : ""}`}
          onClick={() => setTurnAlert(null)}
          role="alert"
        >
          <span className="my-turn-alert-icon" aria-hidden="true">
            {turnAlert.kind === "steal" ? <Sparkles size={20} /> : <BellRing size={20} />}
          </span>
          <span className="my-turn-alert-text">
            <strong>{turnAlert.title}</strong>
            <span>{turnAlert.subtitle}</span>
          </span>
        </button>
      )}

      {dragState?.active && (
        <div
          className="floating-drag-card"
          style={{
            width: dragState.width,
            height: dragState.height,
            transform: `perspective(900px) translate3d(${dragState.x - dragState.offsetX}px, ${dragState.y - dragState.offsetY}px, 36px) rotateX(${dragState.tiltX.toFixed(1)}deg) rotateY(${dragState.tiltY.toFixed(1)}deg) rotateZ(${dragState.tilt.toFixed(1)}deg) scale(1.08)`,
          }}
        >
          {dragState.cardId !== null ? (
            <PlayingCard
              id={dragState.cardId}
              interactive3d={false}
              className="w-full h-full pointer-events-none"
            />
          ) : (
            <CardBack3D className="w-full h-full pointer-events-none" />
          )}
        </div>
      )}

      {flyingCards.map((fc) => (
        <div
          key={fc.key}
          className={`flying-card ${fc.started ? "flying-card-active" : ""}`}
          style={{
            width: fc.width,
            height: fc.height,
            transform: fc.started
              ? `perspective(950px) translate3d(${fc.toX}px, ${fc.toY}px, 12px) rotateX(${fc.toRotateX.toFixed(1)}deg) rotateY(${fc.toRotateY.toFixed(1)}deg) rotateZ(${fc.toRotateZ.toFixed(1)}deg) scale(${fc.scaleTo})`
              : `perspective(950px) translate3d(${fc.fromX}px, ${fc.fromY}px, 44px) rotateX(${fc.fromRotateX.toFixed(1)}deg) rotateY(${fc.fromRotateY.toFixed(1)}deg) rotateZ(${fc.fromRotateZ.toFixed(1)}deg) scale(${fc.scaleFrom})`,
          }}
        >
          {fc.cardId !== null ? (
            <PlayingCard
              id={fc.cardId}
              faceDown={fc.started ? fc.endFaceDown : fc.startFaceDown}
              interactive3d={false}
              className="w-full h-full pointer-events-none"
            />
          ) : fc.mini ? (
            <div className="flying-mini-card">
              <span className="opponent-mini-card-inner">♠</span>
            </div>
          ) : (
            <CardBack3D className="w-full h-full pointer-events-none" />
          )}
        </div>
      ))}

      <Dialog open={leave} onOpenChange={setLeave}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sair da sala?</DialogTitle>
            <DialogDescription>
              {ownWaiting
                ? "Você sairá da fila de espera para a próxima partida."
                : ownEliminated
                  ? "Você foi desclassificado desta partida (0 tokens) e voltará ao salão."
                  : room?.lobby.status === "playing"
                    ? `Ao sair agora, você tem até ${LEAVE_RETURN_GRACE_SECONDS} segundos para retornar. Se não voltar a tempo, suas cartas voltam por baixo do monte (ou o oponente vence se ficar sozinho na sala). Se ninguém ficar no lobby, a sala é desfeita.`
                    : room && room.lobby.player_count <= 1
                      ? "Como não ficará ninguém no lobby, a sala será desfeita imediatamente."
                      : "Você pode voltar ao salão e escolher outra mesa."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-3 justify-end">
            <Button variant="outline" onClick={() => setLeave(false)}>
              Ficar
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => action("leave")}>
              Sair da sala
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

function ArrowRightIcon() {
  return <ArrowUpFromLine className="rotate-90" />;
}
