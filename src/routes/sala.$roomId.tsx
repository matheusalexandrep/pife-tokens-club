import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeft,
  Coins,
  Copy,
  LogOut,
  Shuffle,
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
import { PlayingCard } from "@/components/pife/playing-card";
import { useLobbyUpdates } from "@/components/pife/realtime";
import {
  isSoundEnabled,
  playCountdownTick,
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
import { gameAction, roomState } from "@/lib/pife/game.functions";
import {
  buildOrderedTableSeats,
  canWinHand,
  canWinWithDiscard,
  lobbyEmptyRemainingSeconds,
  lobbyLossPenalty,
  lobbyMatchTokens,
  orderCards,
  playerDisplayName,
  playerInitials,
  tokenFormat,
  TURN_TIMEOUT_SECONDS,
  TURN_WARNING_SECONDS,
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
  startX: number;
  startY: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  tilt: number;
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
  fromRotate: number;
  started: boolean;
};

function GameRoom() {
  const { roomId } = Route.useParams();
  const { player, ready, hasName, setName } = usePlayer();
  const get = useServerFn(roomState);
  const act = useServerFn(gameAction);
  const query = useQueryClient();
  const navigate = useNavigate();
  const connected = useLobbyUpdates(roomId);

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
  const [flyingCard, setFlyingCard] = useState<FlyingCard | null>(null);
  const [justArrivedCard, setJustArrivedCard] = useState<number | null>(null);
  const [leave, setLeave] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [emptySeconds, setEmptySeconds] = useState<number | null>(null);
  const [soundOn, setSoundOn] = useState(true);

  useEffect(() => {
    setSoundOn(isSoundEnabled());
    const unlock = () => unlockTurnAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  const tableAreaRef = useRef<HTMLDivElement | null>(null);
  const deckPileRef = useRef<HTMLDivElement | null>(null);
  const discardPileRef = useRef<HTMLDivElement | null>(null);
  const handAreaRef = useRef<HTMLDivElement | null>(null);
  const pendingInsertIndexRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const flightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arrivalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const own = room?.players.find((p) => p.user_id === player?.id);
  const ownWaiting = Boolean(own?.waiting_next_match);
  const ownEliminated = Boolean(!ownWaiting && (own?.eliminated || (own && own.points <= 0)));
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
    room.players.filter((p) => !p.abandoned).length >= 2,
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
      if (added.length === 1 && previous.length > 0) {
        const arrived = added[0] ?? null;
        if (arrived !== null) {
          setJustArrivedCard(arrived);
          if (arrivalTimerRef.current) clearTimeout(arrivalTimerRef.current);
          arrivalTimerRef.current = setTimeout(() => setJustArrivedCard(null), 360);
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
      if (flightTimerRef.current) clearTimeout(flightTimerRef.current);
      if (arrivalTimerRef.current) clearTimeout(arrivalTimerRef.current);
    },
    [],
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

  useEffect(() => {
    const tick = () =>
      setSeconds(
        room
          ? Math.max(
              0,
              TURN_TIMEOUT_SECONDS -
                Math.floor((Date.now() - new Date(room.updated_at).getTime()) / 1000),
            )
          : TURN_TIMEOUT_SECONDS,
      );
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [room?.updated_at, room]);

  const launchFlight = useCallback(
    (
      cardId: number | null,
      from: { x: number; y: number; width: number; height: number },
      to: { x: number; y: number },
      fromRotate = 0,
    ) => {
      if (flightTimerRef.current) clearTimeout(flightTimerRef.current);
      const key = Date.now() + Math.random();
      setFlyingCard({
        key,
        cardId,
        fromX: from.x,
        fromY: from.y,
        toX: to.x,
        toY: to.y,
        width: from.width,
        height: from.height,
        fromRotate,
        started: false,
      });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setFlyingCard((curr) => (curr && curr.key === key ? { ...curr, started: true } : curr));
        });
      });
      flightTimerRef.current = setTimeout(() => {
        setFlyingCard((curr) => (curr && curr.key === key ? null : curr));
      }, 310);
    },
    [],
  );

  const action = useCallback(
    async (
      name:
        | "start"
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
        await Promise.all([
          query.invalidateQueries({ queryKey: ["room", roomId] }),
          query.invalidateQueries({ queryKey: ["lobbies"] }),
        ]);
        if (name === "leave") await navigate({ to: "/" });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Não foi possível realizar a jogada.");
      } finally {
        setBusy(false);
      }
    },
    [act, navigate, player, query, roomId, selected],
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
    !ownWaiting;

  const canDiscard = Boolean(
    !busy &&
    myTurn &&
    room?.phase === "discard" &&
    room?.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting,
  );

  const readyToWin = Boolean(
    myTurn &&
    room &&
    room.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting &&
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
    !ownWaiting &&
    canWinWithDiscard(hand, room.top_discard, room.lobby.win_cards),
  );

  const canPressWin = Boolean(
    !busy &&
    room &&
    room.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting &&
    ((myTurn &&
      (room.phase === "discard" ||
        (room.phase === "draw" && room.lobby.win_cards === 9 && readyToWin))) ||
      canStealWin),
  );

  const isRoundEnd = room?.lobby.status === "playing" && room.phase === "round_end";

  const turnSoundKey =
    myTurn &&
    room?.lobby.status === "playing" &&
    room.phase === "draw" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting
      ? `${room.round_number ?? 1}:${room.updated_at}`
      : null;
  const lastTurnSoundKey = useRef<string | null>(null);

  useEffect(() => {
    if (turnSoundKey && turnSoundKey !== lastTurnSoundKey.current) {
      lastTurnSoundKey.current = turnSoundKey;
      if (soundOn) playTurnChime(false);
    } else if (!turnSoundKey) {
      lastTurnSoundKey.current = null;
    }
  }, [soundOn, turnSoundKey]);

  const stealSoundKey =
    canStealWin && !myTurn && room ? `${room.round_number ?? 1}:${room.top_discard}` : null;
  const lastStealSoundKey = useRef<string | null>(null);

  useEffect(() => {
    if (stealSoundKey && stealSoundKey !== lastStealSoundKey.current) {
      lastStealSoundKey.current = stealSoundKey;
      if (soundOn) playTurnChime(true);
    } else if (!stealSoundKey) {
      lastStealSoundKey.current = null;
    }
  }, [soundOn, stealSoundKey]);

  const countdownTickKey =
    myTurn &&
    room?.lobby.status === "playing" &&
    room.phase !== "round_end" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting &&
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
    const deckRect = deckPileRef.current?.getBoundingClientRect();
    if (deckRect) {
      const target = getHandTargetPoint();
      launchFlight(
        null,
        { x: deckRect.left, y: deckRect.top, width: deckRect.width, height: deckRect.height },
        { x: target.x, y: target.y },
        -6,
      );
    }
    void action("draw");
  }, [action, busy, drawEnabled, getHandTargetPoint, launchFlight]);

  const triggerAnimatedPickup = useCallback(() => {
    if (busy || room?.top_discard === null || room?.top_discard === undefined) return;
    const discardRect = discardPileRef.current?.getBoundingClientRect();
    if (drawEnabled) {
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
          6,
        );
      }
      void action("pickup");
    } else if (canStealWin) {
      void action("win_discard");
    }
  }, [action, busy, canStealWin, drawEnabled, getHandTargetPoint, launchFlight, room?.top_discard]);

  const triggerAnimatedDiscard = useCallback(
    (cardId: number) => {
      if (!canDiscard) return;
      const discardRect = discardPileRef.current?.getBoundingClientRect();
      const cardEl = handAreaRef.current?.querySelector<HTMLElement>(`[data-card-id="${cardId}"]`);
      if (discardRect && cardEl) {
        const r = cardEl.getBoundingClientRect();
        launchFlight(
          cardId,
          { x: r.left, y: r.top, width: r.width, height: r.height },
          { x: discardRect.left, y: discardRect.top },
          0,
        );
      }
      void action("discard", undefined, cardId);
    },
    [action, canDiscard, launchFlight],
  );

  function startCardDrag(
    e: ReactPointerEvent<HTMLElement>,
    source: "hand" | "deck" | "discard",
    cardId: number | null,
  ) {
    if (e.button !== 0 || busy) return;
    if (source === "deck" && !drawEnabled) return;
    if (source === "discard" && !drawEnabled && !canStealWin) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setDragState({
      source,
      cardId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      tilt: 0,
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
      const tilt = Math.max(-14, Math.min(14, curr.tilt * 0.65 + dx * 0.45));

      let overZone: "none" | "table" | "hand" = "none";
      if (curr.source === "hand") {
        if (
          canDiscard &&
          (isInside(discardPileRef.current, e.clientX, e.clientY, 36) ||
            isInside(tableAreaRef.current, e.clientX, e.clientY, 8))
        ) {
          overZone = "table";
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
            if (targetIndex !== -1) {
              const draggedId = curr.cardId;
              setHand((prev) => {
                const fromIdx = prev.indexOf(draggedId);
                if (fromIdx === -1 || fromIdx === targetIndex) return prev;
                const next = [...prev];
                next.splice(fromIdx, 1);
                next.splice(targetIndex, 0, draggedId);
                return next;
              });
            }
          }
        }
      } else {
        const pulledDown = e.clientY - curr.startY > 55;
        if (isInside(handAreaRef.current, e.clientX, e.clientY, 32) || pulledDown) {
          overZone = "hand";
        }
      }

      setDragState({
        ...curr,
        x: e.clientX,
        y: e.clientY,
        tilt,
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
          const discardRect = discardPileRef.current?.getBoundingClientRect();
          if (discardRect) {
            launchFlight(
              curr.cardId,
              { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
              { x: discardRect.left, y: discardRect.top },
              curr.tilt,
            );
          }
          void action("discard", undefined, curr.cardId);
        } else {
          // Snap-back flight to its slot in hand
          const slotEl = handAreaRef.current?.querySelector<HTMLElement>(
            `[data-card-id="${curr.cardId}"]`,
          );
          if (slotEl) {
            const slotRect = slotEl.getBoundingClientRect();
            launchFlight(
              curr.cardId,
              { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
              { x: slotRect.left, y: slotRect.top },
              curr.tilt,
            );
          }
        }
      } else if (curr.source === "deck" || curr.source === "discard") {
        if (curr.overZone === "hand") {
          const target = getHandTargetPoint(e.clientX);
          pendingInsertIndexRef.current = target.index;
          launchFlight(
            curr.cardId,
            { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
            { x: target.x, y: target.y },
            curr.tilt,
          );
          if (curr.source === "deck") {
            void action("draw");
          } else if (drawEnabled) {
            void action("pickup");
          } else if (canStealWin) {
            void action("win_discard");
          }
        } else {
          // Cancelled drag: glide smoothly back to deck/discard pile
          const originEl = curr.source === "deck" ? deckPileRef.current : discardPileRef.current;
          const originRect = originEl?.getBoundingClientRect();
          if (originRect) {
            launchFlight(
              curr.cardId,
              { x: releaseX, y: releaseY, width: curr.width, height: curr.height },
              { x: originRect.left, y: originRect.top },
              curr.tilt,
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
  }, [isDragging, action, canDiscard, canStealWin, drawEnabled, getHandTargetPoint, launchFlight]);

  return (
    <AppShell title="Mesa de Pife">
      <div className="section-heading game-header">
        <Button variant="ghost" onClick={() => navigate({ to: "/" })}>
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
              if (next) playTurnChime(false);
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
                        {group.map((id) => (
                          <PlayingCard id={id} key={id} />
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
                                      ? " · Eliminado"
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
                  <Button variant="outline" onClick={() => navigate({ to: "/" })}>
                    Voltar ao salão
                    <ArrowLeft />
                  </Button>
                </div>
                {!canStartNewMatch &&
                  !own?.abandoned &&
                  room.players.filter((p) => !p.abandoned).length >= 2 && (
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
                    Os oponentes perderam {tokenFormat(lossPenalty)}{" "}
                    {lossPenalty === 1 ? "token" : "tokens"}.
                  </p>
                </div>

                {room.revealed.length > 0 && (
                  <div className="reveal">
                    {room.revealed.map((group, i) => (
                      <div key={i} className="reveal-group">
                        {group.map((id) => (
                          <PlayingCard id={id} key={id} />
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
                                      ? " · Eliminado"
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
            ) : (
              <>
                <div className="table-stage">
                  <div
                    ref={tableAreaRef}
                    className={`table-area ${dragState?.active && dragState.source === "hand" && canDiscard ? "table-discard-ready" : ""} ${dragState?.active && dragState.overZone === "table" ? "table-discard-hover" : ""}`}
                  >
                    {tableSeats.map(({ seat, player: p, position }) => {
                      const waiting = Boolean(p?.waiting_next_match);
                      const eliminated = Boolean(p && !waiting && (p.eliminated || p.points <= 0));
                      const isSelf = Boolean(p && p.user_id === player?.id);
                      const isCurrent = Boolean(
                        p && room.lobby.status === "playing" && p.user_id === room.turn_id,
                      );
                      const displayName = p ? playerDisplayName(p) : "Lugar livre";
                      return (
                        <div
                          className={`table-seat ${isCurrent ? "current" : ""} ${isSelf ? "self" : ""} ${!p ? "empty" : ""} ${p && (eliminated || p.abandoned || waiting) ? "opacity-60" : ""}`}
                          style={{ left: `${position.left}%`, top: `${position.top}%` }}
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
                              ? waiting
                                ? "Na fila"
                                : `${tokenFormat(p.points)} tokens${
                                    p.abandoned ? " · Saiu" : eliminated ? " · Eliminado" : ""
                                  }`
                              : "Aguardando…"}
                          </small>
                          {p &&
                            room.lobby.status === "playing" &&
                            !eliminated &&
                            !p.abandoned &&
                            !waiting && (
                              <span className="table-seat-cards">{p.card_count} cartas</span>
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
                              <div ref={deckPileRef} className="pile-slot">
                                <Button
                                  variant="card"
                                  className={`card-back ${drawEnabled ? "card-draggable" : ""} ${dragState?.active && dragState.source === "deck" ? "card-drag-origin" : ""}`}
                                  aria-label="Comprar do monte"
                                  disabled={!drawEnabled || busy}
                                  onPointerDown={(e) => startCardDrag(e, "deck", null)}
                                  onClick={() => {
                                    if (suppressClickRef.current) return;
                                    triggerAnimatedDraw();
                                  }}
                                >
                                  <span>♠</span>
                                </Button>
                              </div>
                              <small>MONTE · {room.deck_count} cartas</small>
                            </div>
                            <div className="deck-pile">
                              <div
                                ref={discardPileRef}
                                className={`pile-slot ${dragState?.active && dragState.source === "hand" && canDiscard ? "discard-drop-hint" : ""} ${dragState?.active && dragState.overZone === "table" ? "discard-drop-active" : ""}`}
                              >
                                {room.top_discard !== null ? (
                                  <PlayingCard
                                    id={room.top_discard}
                                    className={`${drawEnabled || canStealWin ? "card-draggable" : ""} ${dragState?.active && dragState.source === "discard" ? "card-drag-origin" : ""}`}
                                    onPointerDown={(e) =>
                                      startCardDrag(e, "discard", room.top_discard)
                                    }
                                    onClick={() => {
                                      if (suppressClickRef.current) return;
                                      triggerAnimatedPickup();
                                    }}
                                  />
                                ) : (
                                  <div className="playing-card bg-secondary" />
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
                    <div className="turn-label">
                      {own?.abandoned
                        ? "Você saiu desta partida."
                        : ownWaiting
                          ? "Partida em andamento · Você está na fila e entrará na mesa assim que esta partida terminar."
                          : ownEliminated
                            ? "Você ficou sem tokens e foi eliminado desta partida."
                            : readyToWin
                              ? "Jogo válido completo! Clique em Bater para vencer a rodada."
                              : canStealWin
                                ? "A carta da lixeira fecha seu jogo! Clique em Bater com lixeira para furar a fila e vencer."
                                : myTurn
                                  ? room.phase === "draw"
                                    ? "Sua vez. Arraste do monte ou da lixeira para sua mão."
                                    : "Sua vez. Arraste uma carta para a mesa para descartar ou clique em Bater."
                                  : `A vez é de ${findName(room.turn_id)}.`}
                      <span
                        className={`ml-3 ${
                          seconds <= 5
                            ? "text-destructive font-semibold"
                            : seconds <= TURN_WARNING_SECONDS
                              ? "text-gold font-semibold"
                              : "text-muted-foreground"
                        }`}
                      >
                        <Clock size={12} className="inline mr-1" />
                        {seconds}s
                      </span>
                    </div>
                    {!ownEliminated && !ownWaiting && (
                      <>
                        <div
                          ref={handAreaRef}
                          className={`hand ${dragState?.active && dragState.source !== "hand" ? "hand-drop-hint" : ""} ${dragState?.active && dragState.source !== "hand" && dragState.overZone === "hand" ? "hand-drop-active" : ""}`}
                          aria-label="Suas cartas"
                        >
                          {hand.map((c) => {
                            const isDragged =
                              dragState?.active &&
                              dragState.source === "hand" &&
                              dragState.cardId === c;
                            return (
                              <PlayingCard
                                id={c}
                                key={c}
                                selected={selected === c && !isDragged}
                                className={`card-draggable ${isDragged ? "card-dragging-slot" : ""} ${justArrivedCard === c ? "card-just-arrived" : ""}`}
                                onPointerDown={(e) => startCardDrag(e, "hand", c)}
                                onClick={() => {
                                  if (suppressClickRef.current) return;
                                  setSelected(selected === c ? null : c);
                                }}
                              />
                            );
                          })}
                        </div>
                        <div className="table-controls">
                          <Button
                            variant="outline"
                            disabled={!drawEnabled || busy}
                            onClick={triggerAnimatedDraw}
                          >
                            <ArrowDownToLine />
                            Comprar
                          </Button>
                          <Button
                            variant="outline"
                            disabled={!drawEnabled || busy || room.top_discard === null}
                            onClick={triggerAnimatedPickup}
                          >
                            Pegar lixeira
                          </Button>
                          <Button
                            variant="outline"
                            disabled={!canDiscard || selected === null}
                            onClick={() => {
                              if (selected !== null) triggerAnimatedDiscard(selected);
                            }}
                          >
                            <ArrowUpFromLine />
                            Descartar
                          </Button>
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setHand(orderCards(hand));
                              setSelected(null);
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
                    {seconds === 0 && !own?.abandoned && !ownEliminated && !ownWaiting && (
                      <div className="text-center mt-4">
                        <Button variant="outline" disabled={busy} onClick={() => action("timeout")}>
                          Passar turno por inatividade
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )
      )}

      {dragState?.active && (
        <div
          className="floating-drag-card"
          style={{
            width: dragState.width,
            height: dragState.height,
            transform: `translate3d(${dragState.x - dragState.offsetX}px, ${dragState.y - dragState.offsetY}px, 0) rotate(${dragState.tilt.toFixed(1)}deg) scale(1.08)`,
          }}
        >
          {dragState.cardId !== null ? (
            <PlayingCard id={dragState.cardId} className="w-full h-full pointer-events-none" />
          ) : (
            <div className="playing-card card-back w-full h-full pointer-events-none">
              <span>♠</span>
            </div>
          )}
        </div>
      )}

      {flyingCard && (
        <div
          key={flyingCard.key}
          className={`flying-card ${flyingCard.started ? "flying-card-active" : ""}`}
          style={{
            width: flyingCard.width,
            height: flyingCard.height,
            transform: flyingCard.started
              ? `translate3d(${flyingCard.toX}px, ${flyingCard.toY}px, 0) rotate(0deg) scale(1)`
              : `translate3d(${flyingCard.fromX}px, ${flyingCard.fromY}px, 0) rotate(${flyingCard.fromRotate.toFixed(1)}deg) scale(1.06)`,
          }}
        >
          {flyingCard.cardId !== null ? (
            <PlayingCard id={flyingCard.cardId} className="w-full h-full pointer-events-none" />
          ) : (
            <div className="playing-card card-back w-full h-full pointer-events-none">
              <span>♠</span>
            </div>
          )}
        </div>
      )}

      <Dialog open={leave} onOpenChange={setLeave}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sair da sala?</DialogTitle>
            <DialogDescription>
              {ownWaiting
                ? "Você sairá da fila de espera para a próxima partida."
                : room?.lobby.status === "playing"
                  ? "Ao sair agora, você abandona a partida em andamento."
                  : room && room.lobby.player_count <= 1
                    ? "Se todos saírem, a sala ficará vazia e sumirá automaticamente em 1 minuto."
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
