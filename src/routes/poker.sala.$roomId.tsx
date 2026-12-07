import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  BellRing,
  Check,
  Clock,
  Coins,
  Copy,
  Flame,
  Hand,
  LogOut,
  Play,
  RotateCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  UserRound,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Eye,
} from "lucide-react";
import { AppShell } from "@/components/pife/app-shell";
import { usePlayer } from "@/components/pife/player-context";
import { CardBack3D, PlayingCard } from "@/components/pife/playing-card";
import {
  isSoundEnabled,
  playCardDrawSound,
  playChipSound,
  playCountdownTick,
  playMyTurnAlert,
  playShowdownWinSound,
  setSoundEnabled,
  unlockTurnAudio,
} from "@/components/pife/sound";
import { usePokerUpdates } from "@/components/poker/realtime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { pokerRoomState } from "@/lib/poker/poker.functions";
import {
  buildOrderedPokerSeats,
  formatPokerActionLabel,
  POKER_NEXT_HAND_DELAY_SECONDS,
  POKER_PHASE_LABELS,
  POKER_TURN_TIMEOUT_SECONDS,
  type PokerPlayer,
} from "@/lib/poker/types";
import { computeAvailablePokerActions, evaluateBestPokerHand } from "@/lib/poker/engine";
import {
  cardFullName,
  playerInitials,
  tokenFormat,
  TURN_CRITICAL_SECONDS,
  TURN_WARNING_SECONDS,
} from "@/lib/pife/types";
import { toast } from "sonner";

export const Route = createFileRoute("/poker/sala/$roomId")({
  head: () => ({
    meta: [
      { title: "Mesa de Poker — Pife Club" },
      {
        name: "description",
        content: "Partida de Poker em tempo real com fichas virtuais.",
      },
    ],
  }),
  component: PokerRoomPage,
});

function seatStatusMeta(
  p: PokerPlayer,
  isCurrentTurn: boolean,
  isWinner: boolean,
  status: string,
): { label: string; tone: "winner" | "thinking" | "allin" | "fold" | "spectator" | "waiting" } {
  if (isWinner) return { label: "Vencedor", tone: "winner" };
  if (p.spectating) {
    return {
      label: p.chips <= 0 ? "Desclassificado" : "Espectador",
      tone: "spectator",
    };
  }
  if (p.waiting_next_hand) return { label: "Próx. mão", tone: "waiting" };
  if (p.folded) return { label: "Fold", tone: "fold" };
  if (p.all_in) return { label: "All-in", tone: "allin" };
  if (status === "playing" && isCurrentTurn) return { label: "Pensando", tone: "thinking" };
  return { label: "Aguardando", tone: "waiting" };
}

function PokerRoomPage() {
  const { roomId } = Route.useParams();
  const { player, ready, hasName, setName } = usePlayer();
  const { connected, sendAction, requestSync } = usePokerUpdates(roomId);
  const query = useQueryClient();
  const navigate = useNavigate();

  const loadRoom = useServerFn(pokerRoomState);

  const [nameInput, setNameInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [betInput, setBetInput] = useState(20);
  const [seconds, setSeconds] = useState(POKER_TURN_TIMEOUT_SECONDS);
  const [nextHandSecs, setNextHandSecs] = useState<number | null>(null);
  const [potPulseKey, setPotPulseKey] = useState(0);

  const clockOffsetRef = useRef(0);
  const prevCommunityCountRef = useRef(0);
  const prevPotRef = useRef(0);
  const prevHandNumRef = useRef(0);
  const lastTurnKeyRef = useRef<string | null>(null);
  const lastShowdownKeyRef = useRef<string | null>(null);
  const lastTickKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setSoundOn(isSoundEnabled());
  }, []);

  const {
    data: room,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["poker-room", roomId, player?.id],
    enabled: Boolean(ready && player && hasName),
    queryFn: () =>
      loadRoom({
        data: { room: roomId, player_id: player!.id, player_secret: player!.secret },
      }),
    retry: false,
  });

  // Sync server clock offset
  useEffect(() => {
    if (!room?.server_now) return;
    const serverMs = Date.parse(room.server_now);
    if (!Number.isNaN(serverMs)) {
      clockOffsetRef.current = serverMs - Date.now();
    }
  }, [room?.server_now]);

  // Turn countdown & auto next-hand countdown
  useEffect(() => {
    const updatedAtMs = room?.updated_at ? Date.parse(room.updated_at) : null;
    const endedAtMs = room?.hand_ended_at ? Date.parse(room.hand_ended_at) : null;

    const tick = () => {
      const now = Date.now() + clockOffsetRef.current;
      setSeconds(
        updatedAtMs !== null && !Number.isNaN(updatedAtMs)
          ? Math.max(0, POKER_TURN_TIMEOUT_SECONDS - Math.floor((now - updatedAtMs) / 1000))
          : POKER_TURN_TIMEOUT_SECONDS,
      );
      if (room?.phase === "showdown" && endedAtMs !== null && !Number.isNaN(endedAtMs)) {
        setNextHandSecs(
          Math.max(0, POKER_NEXT_HAND_DELAY_SECONDS - Math.floor((now - endedAtMs) / 1000)),
        );
      } else {
        setNextHandSecs(null);
      }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [room?.hand_ended_at, room?.phase, room?.updated_at]);

  // Safety-net sync nudge when a turn timer or next-hand countdown hits 0s
  useEffect(() => {
    if (!room || room.lobby.status !== "playing") return;
    const hitTurnZero =
      (room.phase === "preflop" ||
        room.phase === "flop" ||
        room.phase === "turn" ||
        room.phase === "river") &&
      seconds <= 0;
    const hitNextHandZero = room.phase === "showdown" && nextHandSecs !== null && nextHandSecs <= 0;
    if (!hitTurnZero && !hitNextHandZero) return;
    const timer = setTimeout(() => {
      requestSync();
    }, 350);
    return () => clearTimeout(timer);
  }, [nextHandSecs, requestSync, room, seconds]);

  const own = room?.players.find((p) => p.user_id === player?.id);
  const isHost = room?.lobby.host_id === player?.id;
  const isMyTurn = Boolean(
    room &&
    player &&
    room.lobby.status === "playing" &&
    room.phase !== "showdown" &&
    room.turn_id === player.id &&
    own &&
    !own.folded &&
    !own.all_in &&
    !own.spectating &&
    !own.waiting_next_hand,
  );

  const actions = useMemo(
    () =>
      computeAvailablePokerActions({
        isMyTurn,
        chips: own?.chips ?? 0,
        roundBet: own?.round_bet ?? 0,
        currentBet: room?.current_bet ?? 0,
        minRaise: room?.min_raise ?? room?.lobby.big_blind ?? 20,
        bigBlind: room?.lobby.big_blind ?? 20,
      }),
    [
      isMyTurn,
      own?.chips,
      own?.round_bet,
      room?.current_bet,
      room?.lobby.big_blind,
      room?.min_raise,
    ],
  );

  // Always start bet slider/input at the minimum valid bet whenever a new betting turn begins
  const betTurnKey =
    actions.canBetOrRaise && room
      ? `${room.hand_number}:${room.phase}:${room.current_bet}:${room.updated_at}`
      : null;

  useEffect(() => {
    if (!betTurnKey) return;
    setBetInput(actions.minTargetBet);
  }, [betTurnKey, actions.minTargetBet]);

  // Sound & animation cues for card deals, community reveals, pot growth, turn alerts, and Showdown wins
  useEffect(() => {
    if (!room) return;
    const commLen = room.community.length;
    if (room.hand_number !== prevHandNumRef.current) {
      prevHandNumRef.current = room.hand_number;
      prevCommunityCountRef.current = commLen;
      if (room.hand_number > 0 && soundOn) playCardDrawSound(false);
    } else if (commLen > prevCommunityCountRef.current) {
      prevCommunityCountRef.current = commLen;
      if (soundOn) playCardDrawSound(false);
    }

    if (room.pot !== prevPotRef.current) {
      if (room.pot > prevPotRef.current) {
        setPotPulseKey((k) => k + 1);
        if (soundOn) playChipSound(room.pot - prevPotRef.current >= room.lobby.big_blind * 4);
      }
      prevPotRef.current = room.pot;
    }
  }, [room, soundOn]);

  useEffect(() => {
    const key = isMyTurn && room ? `${room.hand_number}:${room.phase}:${room.updated_at}` : null;
    if (key && key !== lastTurnKeyRef.current) {
      lastTurnKeyRef.current = key;
      if (soundOn) playMyTurnAlert();
    } else if (!key) {
      lastTurnKeyRef.current = null;
    }
  }, [isMyTurn, room, soundOn]);

  useEffect(() => {
    if (!room || !isMyTurn || seconds < 1 || seconds > TURN_WARNING_SECONDS) {
      lastTickKeyRef.current = null;
      return;
    }
    const key = `${room.updated_at}:${seconds}`;
    if (key !== lastTickKeyRef.current) {
      lastTickKeyRef.current = key;
      if (soundOn) playCountdownTick(seconds);
    }
  }, [isMyTurn, room, seconds, soundOn]);

  useEffect(() => {
    if (!room || !player || room.phase !== "showdown" || !room.showdown_result) return;
    const key = `${room.hand_number}:${room.hand_ended_at ?? ""}`;
    if (key === lastShowdownKeyRef.current) return;
    lastShowdownKeyRef.current = key;
    const iWon = room.showdown_result.winners.some((w) => w.user_id === player.id);
    if (iWon && soundOn) {
      playShowdownWinSound();
    }
  }, [player, room, soundOn]);

  const lastDealerDrawSoundRef = useRef<string | null>(null);
  useEffect(() => {
    if (!room || room.phase !== "dealer_draw") {
      lastDealerDrawSoundRef.current = null;
      return;
    }
    const key = `${room.dealer_draw_round ?? 1}:${room.dealer_draw_revealed ? "rev" : "deal"}:${room.dealer_draw_winner_id ?? ""}`;
    if (key === lastDealerDrawSoundRef.current) return;
    lastDealerDrawSoundRef.current = key;
    if (!soundOn) return;
    if (room.dealer_draw_winner_id) {
      playShowdownWinSound();
    } else {
      playCardDrawSound();
    }
  }, [room, soundOn]);

  const ownLiveHand = useMemo(() => {
    if (!own || own.hand.length < 2 || !room || room.community.length < 3 || own.folded)
      return null;
    return evaluateBestPokerHand([...own.hand, ...room.community]);
  }, [own, room]);

  const primaryWinner = useMemo(() => {
    if (room?.phase !== "showdown" || !room.showdown_result) return null;
    return room.showdown_result.primary_winner ?? room.showdown_result.winners[0] ?? null;
  }, [room?.phase, room?.showdown_result]);

  const winnerIds = useMemo(() => {
    const set = new Set<string>();
    if (primaryWinner) {
      set.add(primaryWinner.user_id);
    }
    return set;
  }, [primaryWinner]);

  const winningCardSet = useMemo(() => {
    const set = new Set<number>();
    if (primaryWinner) {
      for (const c of primaryWinner.best_cards) set.add(c);
    }
    return set;
  }, [primaryWinner]);

  const runAction = useCallback(
    async (
      name:
        | "join"
        | "start"
        | "dealer_draw_reveal"
        | "dealer_draw_tiebreak"
        | "begin_after_dealer_draw"
        | "fold"
        | "check"
        | "call"
        | "bet"
        | "raise"
        | "all_in"
        | "next_hand"
        | "new_match"
        | "leave",
      payload?: Record<string, string | number | boolean>,
    ) => {
      if (!player) return;
      unlockTurnAudio();
      setBusy(true);
      try {
        await sendAction({
          action: name,
          room: roomId,
          player_id: player.id,
          player_secret: player.secret,
          ...(payload ? { payload } : {}),
        });
        if (name === "leave") {
          setLeaveOpen(false);
          query.removeQueries({ queryKey: ["poker-room", roomId] });
          await query.invalidateQueries({ queryKey: ["poker-lobbies"] });
          await navigate({ to: "/poker" });
        } else {
          await Promise.all([
            query.invalidateQueries({ queryKey: ["poker-room", roomId] }),
            query.invalidateQueries({ queryKey: ["poker-lobbies"] }),
          ]);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Não foi possível completar a ação.");
      } finally {
        setBusy(false);
      }
    },
    [navigate, player, query, roomId, sendAction],
  );

  async function handleJoinWithName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const clean = nameInput.trim();
    if (clean.length < 2) {
      toast.error("Digite um nome com pelo menos 2 caracteres.");
      return;
    }
    setName(clean);
    await runAction("join", { player_name: clean });
  }

  function copyInvite() {
    if (!room?.invite) return;
    void navigator.clipboard.writeText(room.invite);
    toast.success(`Código ${room.invite} copiado!`);
  }

  const orderedSeats = useMemo(
    () =>
      room
        ? buildOrderedPokerSeats(room.players, room.lobby.capacity, player?.id, room.lobby.status)
        : [],
    [player?.id, room],
  );

  const presentCount = room?.players.filter((p) => !p.abandoned && !p.left_at).length ?? 0;
  const activeTurnPlayer = room?.players.find((p) => p.user_id === room.turn_id);
  const canStartGame = Boolean(room?.lobby.status === "waiting" && isHost && presentCount >= 2);
  const canStartNewMatch = Boolean(room?.lobby.status === "finished" && presentCount >= 2);
  const hasOwnDock = Boolean(own && !own.abandoned);
  const ownIsDealer = Boolean(own && room && room.dealer_seat === own.seat && room.hand_number > 0);
  const ownIsSB = Boolean(own && room && room.sb_user_id === own.user_id && room.hand_number > 0);
  const ownIsBB = Boolean(own && room && room.bb_user_id === own.user_id && room.hand_number > 0);
  const mobileOpponentCount = hasOwnDock
    ? Math.max(1, orderedSeats.filter((s) => s.player?.user_id !== player?.id).length)
    : orderedSeats.length;
  const isDealerDraw = Boolean(
    room && room.lobby.status === "playing" && room.phase === "dealer_draw",
  );
  const dealerDrawRound = room?.dealer_draw_round ?? 1;
  const dealerDrawParticipants = room?.dealer_draw_participants ?? [];
  const dealerDrawCards = room?.dealer_draw_cards ?? {};
  const dealerDrawPrevCards = room?.dealer_draw_prev_cards ?? {};
  const dealerDrawRevealed = Boolean(room?.dealer_draw_revealed);
  const dealerDrawTiedIds = room?.dealer_draw_tied_ids ?? [];
  const dealerDrawWinnerId = room?.dealer_draw_winner_id ?? null;
  const dealerDrawWinner = dealerDrawWinnerId
    ? room?.players.find((p) => p.user_id === dealerDrawWinnerId)
    : null;
  const dealerDrawPlayers = useMemo(
    () =>
      room
        ? room.players
            .filter((p) => !p.abandoned && !p.waiting_next_hand)
            .sort((a, b) => a.seat - b.seat)
        : [],
    [room],
  );

  return (
    <AppShell title={room ? `Poker · ${room.lobby.name}` : "Mesa de Poker"}>
      <div className="poker-top-bar">
        <div className="poker-top-bar-left">
          <Button
            variant="ghost"
            size="sm"
            className="poker-back-btn"
            disabled={busy}
            onClick={() => {
              if (room && own && !own.abandoned) {
                if (room.lobby.status === "playing" && !own.folded && !own.spectating) {
                  setLeaveOpen(true);
                } else {
                  void runAction("leave");
                }
              } else {
                void navigate({ to: "/poker" });
              }
            }}
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">Mesas</span>
          </Button>
          {room && (
            <div className="poker-top-bar-info">
              <h1 className="poker-room-title">{room.lobby.name}</h1>
              <span className="poker-phase-badge">
                {room.hand_number > 0 ? `Mão #${room.hand_number} · ` : ""}
                {POKER_PHASE_LABELS[room.phase]}
              </span>
              <span className="poker-room-meta hidden md:inline">
                Blinds {tokenFormat(room.lobby.small_blind)}/{tokenFormat(room.lobby.big_blind)} ·{" "}
                {presentCount}/{room.lobby.capacity} jog.
              </span>
            </div>
          )}
        </div>

        <div className="poker-top-bar-right">
          {room?.invite && (
            <button type="button" onClick={copyInvite} className="invite-pill poker-invite-pill">
              <span>{room.invite}</span>
              <Copy size={12} />
            </button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            title={soundOn ? "Desativar som" : "Ativar som"}
            aria-label={soundOn ? "Desativar som" : "Ativar som"}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              setSoundEnabled(next);
              unlockTurnAudio();
              if (next) playChipSound();
            }}
          >
            {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </Button>
          <span className="text-xs text-muted-foreground flex items-center gap-1.5">
            {connected ? <Wifi size={13} /> : <WifiOff size={13} />}
            <span className="hidden lg:inline">{connected ? "Conectado" : "Reconectando…"}</span>
          </span>
          {room && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5"
              onClick={() => setLeaveOpen(true)}
              disabled={busy || own?.abandoned}
            >
              <LogOut size={13} />
              <span className="hidden sm:inline">Sair</span>
            </Button>
          )}
        </div>
      </div>

      {!ready ? (
        <div className="empty-state">Preparando a mesa de Poker…</div>
      ) : !hasName ? (
        <div className="empty-state max-w-md mx-auto">
          <UserRound size={30} />
          <h2 className="text-xl text-foreground mb-2">Seu lugar na mesa de Poker está pronto.</h2>
          <p className="text-xs mb-5">
            Digite seu nome para sentar e receber suas fichas virtuais.
          </p>
          <form onSubmit={handleJoinWithName} className="form-stack max-w-xs mx-auto text-left">
            <label className="field">
              Seu nome
              <Input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                minLength={2}
                maxLength={24}
                placeholder="Ex.: Matheus"
                required
              />
            </label>
            <Button type="submit" disabled={busy}>
              Sentar na mesa
            </Button>
          </form>
        </div>
      ) : isLoading ? (
        <div className="empty-state">Carregando mesa de Poker…</div>
      ) : error || !room ? (
        <div className="empty-state max-w-md mx-auto">
          <ShieldAlert size={30} className="text-destructive" />
          <h2 className="text-lg text-foreground mt-2 mb-2">
            {error instanceof Error ? error.message : "Mesa de Poker não encontrada."}
          </h2>
          <p className="text-xs mb-5">
            Se você recebeu o link de uma mesa pública, clique abaixo para sentar.
          </p>
          <div className="flex flex-wrap gap-3 justify-center">
            <Button
              disabled={busy}
              onClick={() => runAction("join", { player_name: player!.name })}
            >
              Entrar nesta mesa
            </Button>
            <Button variant="outline" onClick={() => navigate({ to: "/poker" })}>
              Voltar às mesas
            </Button>
          </div>
        </div>
      ) : (
        <div className={`poker-room-wrap ${hasOwnDock ? "has-own-dock" : ""}`}>
          {/* Spectator / busted notice */}
          {own?.spectating && room.lobby.status === "playing" && (
            <div className="turn-banner poker-turn-strip mb-2">
              <div className="turn-banner-main">
                <span className="turn-banner-avatar">
                  <Eye size={16} />
                </span>
                <div className="turn-banner-copy">
                  <span className="turn-banner-badge">Desclassificado</span>
                  <h2 className="turn-banner-title">
                    Suas fichas chegaram a 0 — você foi desclassificado
                  </h2>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => setLeaveOpen(true)}>
                Sair
              </Button>
            </div>
          )}

          {isDealerDraw ? (
            <section className="poker-dealer-draw-stage" aria-label="Sorteio do Dealer">
              <div className="poker-dealer-draw-header">
                <span className="eyebrow">
                  {dealerDrawRound > 1
                    ? `SORTEIO DO DEALER · DESEMPATE (RODADA ${dealerDrawRound})`
                    : "SORTEIO DO DEALER"}
                </span>
                <h2 className="poker-dealer-draw-title">Quem será o Dealer?</h2>
                <p className="poker-dealer-draw-subtitle">
                  {dealerDrawWinner
                    ? `${dealerDrawWinner.player_name} venceu o sorteio e será o Dealer da primeira mão!`
                    : dealerDrawRevealed && dealerDrawTiedIds.length >= 2
                      ? "Empate na maior carta! Novo sorteio apenas entre os jogadores empatados…"
                      : dealerDrawRound > 1
                        ? "Distribuindo novas cartas fechadas apenas para os jogadores empatados…"
                        : "Distribuindo 1 carta fechada do baralho de 52 cartas para cada jogador…"}
                </p>
                <p className="poker-dealer-draw-rule">
                  Ordem:{" "}
                  <strong>
                    A &gt; K &gt; Q &gt; J &gt; 10 &gt; 9 &gt; 8 &gt; 7 &gt; 6 &gt; 5 &gt; 4 &gt; 3
                    &gt; 2
                  </strong>{" "}
                  · Ás é a maior carta · Naipes não desempatam
                </p>
              </div>

              {dealerDrawWinner && (
                <div className="poker-dealer-winner-banner">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="poker-role-chip is-dealer shrink-0" title="Dealer">
                      D
                    </span>
                    <div className="text-left min-w-0">
                      <strong className="block text-sm text-foreground">
                        {dealerDrawWinner.player_name} venceu o sorteio e será o Dealer da primeira
                        mão!
                      </strong>
                      <span className="text-xs text-muted-foreground">
                        Recolhendo e embaralhando as 52 cartas, aplicando blinds e iniciando a mão
                        #1…
                      </span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void runAction("begin_after_dealer_draw")}
                    className="shrink-0 gap-1.5"
                  >
                    <Play size={13} />
                    Começar mão #1
                  </Button>
                </div>
              )}

              <div className="poker-dealer-draw-grid" data-player-count={dealerDrawPlayers.length}>
                {dealerDrawPlayers.map((p, idx) => {
                  const isSelf = p.user_id === player?.id;
                  const inCurrentRound = dealerDrawParticipants.includes(p.user_id);
                  const currentCard = dealerDrawCards[p.user_id];
                  const prevCard = dealerDrawPrevCards[p.user_id];
                  const isWinner = Boolean(dealerDrawWinnerId && dealerDrawWinnerId === p.user_id);
                  const isTied = Boolean(
                    dealerDrawRevealed &&
                    !dealerDrawWinnerId &&
                    dealerDrawTiedIds.includes(p.user_id),
                  );
                  const showFaceDown = inCurrentRound && !dealerDrawRevealed;
                  const revealedCard =
                    currentCard !== undefined
                      ? currentCard
                      : !inCurrentRound && prevCard !== undefined
                        ? prevCard
                        : undefined;

                  let statusText = "Carta fechada";
                  let statusTone = "waiting";
                  if (isWinner) {
                    statusText = "Dealer";
                    statusTone = "winner";
                  } else if (isTied) {
                    statusText = "Empatado";
                    statusTone = "tied";
                  } else if (!inCurrentRound && dealerDrawRound > 1) {
                    statusText = "Fora do desempate";
                    statusTone = "out";
                  } else if (dealerDrawRevealed && revealedCard !== undefined) {
                    statusText = "Revelada";
                    statusTone = "revealed";
                  }

                  return (
                    <div
                      key={p.user_id}
                      className={`poker-dealer-player-card ${isWinner ? "is-winner" : ""} ${isTied ? "is-tied" : ""} ${!inCurrentRound && dealerDrawRound > 1 ? "opacity-65" : ""}`}
                    >
                      {isWinner && (
                        <div className="poker-role-chips">
                          <span className="poker-role-chip is-dealer" title="Dealer da 1ª mão">
                            D
                          </span>
                        </div>
                      )}
                      <div className="poker-dealer-player-top">
                        <span className="avatar !w-8 !h-8 !text-[11px]">
                          {playerInitials(p.player_name)}
                        </span>
                        <div className="min-w-0 text-left">
                          <p className="text-xs font-semibold text-foreground truncate">
                            {isSelf ? `${p.player_name} (Você)` : p.player_name}
                          </p>
                          <span className={`poker-dealer-status tone-${statusTone}`}>
                            {statusText}
                          </span>
                        </div>
                      </div>

                      <div className="poker-dealer-card-slot">
                        {showFaceDown ? (
                          <div
                            key={`down-${dealerDrawRound}-${p.user_id}`}
                            className="poker-dealer-card-dealt"
                            style={{ "--deal-idx": idx } as CSSProperties}
                          >
                            <CardBack3D
                              stackDepth={0}
                              disabled
                              ariaLabel={`Carta fechada de ${p.player_name}`}
                            />
                          </div>
                        ) : revealedCard !== undefined ? (
                          <div
                            key={`up-${dealerDrawRound}-${revealedCard}`}
                            className={`poker-dealer-card-flipped ${isWinner ? "is-winning-card" : ""}`}
                          >
                            <PlayingCard id={revealedCard} interactive3d={false} />
                          </div>
                        ) : null}
                      </div>

                      <span className="poker-dealer-card-caption">
                        {showFaceDown
                          ? "Aguardando revelação…"
                          : revealedCard !== undefined
                            ? `${p.player_name}: ${cardFullName(revealedCard).name}`
                            : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <>
              {/* Oval Poker Table (perimeter seats outside reserved center board; clean grid above felt on mobile) */}
              <div className="table-stage poker-table-stage" data-seat-count={orderedSeats.length}>
                <div className="poker-seats-layer" data-opp-count={mobileOpponentCount}>
                  {orderedSeats.map(({ seat, player: p, position }) => {
                    const isSelf = Boolean(p && p.user_id === player?.id);
                    const isTurn = Boolean(
                      p && room.turn_id === p.user_id && room.phase !== "showdown",
                    );
                    const isDealer = Boolean(
                      p && room.dealer_seat === p.seat && room.hand_number > 0,
                    );
                    const isSB = Boolean(
                      p && room.sb_user_id === p.user_id && room.hand_number > 0,
                    );
                    const isBB = Boolean(
                      p && room.bb_user_id === p.user_id && room.hand_number > 0,
                    );
                    const isWinner = Boolean(p && winnerIds.has(p.user_id));
                    const statusInfo = p
                      ? seatStatusMeta(p, isTurn, isWinner, room.lobby.status)
                      : null;
                    const showdownHand =
                      p && room.phase === "showdown"
                        ? room.showdown_result?.hands.find((h) => h.user_id === p.user_id)
                        : null;

                    return (
                      <div
                        key={p ? p.user_id : `empty-${seat}`}
                        data-zone={position.zone}
                        className={`table-seat poker-seat ${isTurn ? "current" : ""} ${isSelf ? "self" : ""} ${!p ? "empty" : ""} ${p?.folded || p?.spectating ? "opacity-60" : ""} ${isWinner ? "is-winner" : ""}`}
                        style={{ left: `${position.left}%`, top: `${position.top}%` }}
                      >
                        {/* Dealer / SB / BB chips */}
                        {(isDealer || isSB || isBB) && (
                          <div className="poker-role-chips">
                            {isDealer && (
                              <span className="poker-role-chip is-dealer" title="Dealer (Botão)">
                                D
                              </span>
                            )}
                            {isSB && (
                              <span className="poker-role-chip is-sb" title="Small Blind">
                                SB
                              </span>
                            )}
                            {isBB && (
                              <span className="poker-role-chip is-bb" title="Big Blind">
                                BB
                              </span>
                            )}
                          </div>
                        )}

                        <span className="avatar">
                          {p ? playerInitials(p.player_name) : <Users size={13} />}
                        </span>
                        <p title={p?.player_name ?? "Lugar livre"}>
                          {p ? (isSelf ? `${p.player_name} (Você)` : p.player_name) : "Lugar livre"}
                        </p>
                        <small className="poker-seat-chips">
                          {p ? `${tokenFormat(p.chips)} fichas` : "Livre"}
                        </small>

                        {p && statusInfo && (
                          <span className={`poker-status-pill tone-${statusInfo.tone}`}>
                            {statusInfo.label}
                          </span>
                        )}

                        {p && p.last_action && room.lobby.status === "playing" && (
                          <span className="poker-last-action">
                            {formatPokerActionLabel(p.last_action, p.last_action_amount)}
                          </span>
                        )}

                        {/* Opponent hole cards (back during play, face-up at Showdown!) */}
                        {p && !isSelf && p.card_count > 0 && room.lobby.status === "playing" && (
                          <div className="poker-opponent-cards">
                            {p.hand.length === 2 ? (
                              p.hand.map((cardId) => (
                                <div
                                  key={cardId}
                                  className={`poker-mini-revealed ${winningCardSet.has(cardId) ? "is-winning-card" : ""}`}
                                >
                                  <PlayingCard id={cardId} interactive3d={false} />
                                </div>
                              ))
                            ) : (
                              <>
                                <span className="opponent-mini-card poker-mini-back">
                                  <span className="opponent-mini-card-inner">♠</span>
                                </span>
                                <span className="opponent-mini-card poker-mini-back">
                                  <span className="opponent-mini-card-inner">♠</span>
                                </span>
                              </>
                            )}
                          </div>
                        )}

                        {showdownHand && (
                          <span className="poker-showdown-hand-tag">{showdownHand.hand_name}</span>
                        )}

                        {p && p.round_bet > 0 && (
                          <span className="poker-bet-chip">
                            <Coins size={10} />
                            {tokenFormat(p.round_bet)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="table-area poker-table-area">
                  {/* Center of Poker Table */}
                  <div className="table-center poker-center">
                    {room.lobby.status === "waiting" ? (
                      <div className="text-center max-w-xs px-3">
                        <span className="eyebrow">MESA PRONTA PARA COMEÇAR</span>
                        <h2 className="text-lg font-semibold text-foreground mt-1 mb-2">
                          {presentCount < 2
                            ? "Aguardando mais jogadores…"
                            : isHost
                              ? "Todos prontos para dar as cartas!"
                              : "Aguardando o anfitrião iniciar…"}
                        </h2>
                        <p className="text-xs text-muted-foreground mb-4">
                          Blinds {tokenFormat(room.lobby.small_blind)}/
                          {tokenFormat(room.lobby.big_blind)} ·{" "}
                          {tokenFormat(room.lobby.starting_chips)} fichas iniciais.
                        </p>
                        {canStartGame && (
                          <Button
                            disabled={busy}
                            onClick={() => runAction("start")}
                            className="gap-2"
                          >
                            <Play size={15} />
                            {busy ? "Distribuindo…" : "Iniciar partida de Poker"}
                          </Button>
                        )}
                      </div>
                    ) : room.lobby.status === "finished" ? (
                      <div className="text-center max-w-sm px-3">
                        <Trophy size={34} className="mx-auto text-gold mb-2" />
                        <h2 className="text-xl font-semibold text-foreground">
                          Partida encerrada!
                        </h2>
                        <p className="text-xs text-muted-foreground mt-1 mb-4">
                          {room.players
                            .filter((p) => !p.abandoned && p.chips > 0)
                            .map(
                              (p) => `${p.player_name} terminou com ${tokenFormat(p.chips)} fichas`,
                            )
                            .join(" · ") || "Sem jogadores com fichas restantes."}
                        </p>
                        <div className="flex flex-wrap justify-center gap-2">
                          {canStartNewMatch && (
                            <Button disabled={busy} onClick={() => runAction("new_match")}>
                              <RotateCw size={15} />
                              Nova partida (recomeçar fichas)
                            </Button>
                          )}
                          <Button variant="outline" onClick={() => runAction("leave")}>
                            Voltar às mesas
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Pot & Side Pots */}
                        <div key={potPulseKey} className="poker-pot-area">
                          <div className="poker-main-pot">
                            <Coins size={15} className="text-gold" />
                            <span>POTE TOTAL</span>
                            <strong>{tokenFormat(room.pot)}</strong>
                          </div>
                          {room.side_pots.length > 1 && (
                            <div className="poker-side-pots">
                              {room.side_pots.map((sp, idx) => (
                                <span key={idx} className="poker-side-pot-pill">
                                  {idx === 0 ? "Principal" : `Secundário #${idx}`}:{" "}
                                  <strong>{tokenFormat(sp.amount)}</strong>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 5 Community Card Slots (Flop / Turn / River) */}
                        <div className="poker-community-board" aria-label="Cartas comunitárias">
                          {Array.from({ length: 5 }, (_, slotIdx) => {
                            const cardId = room.community[slotIdx];
                            const isWinning = cardId !== undefined && winningCardSet.has(cardId);
                            return (
                              <div
                                key={slotIdx}
                                className={`poker-board-slot ${cardId !== undefined ? "is-dealt" : ""} ${isWinning ? "is-winning-card" : ""}`}
                                style={{ "--board-delay": `${slotIdx * 90}ms` } as CSSProperties}
                              >
                                {cardId !== undefined ? (
                                  <PlayingCard id={cardId} interactive3d={false} />
                                ) : (
                                  <span className="poker-board-placeholder">
                                    {slotIdx < 3 ? "FLOP" : slotIdx === 3 ? "TURN" : "RIVER"}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Live action ticker */}
                        {room.last_event && (
                          <div className="poker-live-event">{room.last_event}</div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Showdown Banner — Single Primary Winner */}
              {room.lobby.status === "playing" &&
                room.phase === "showdown" &&
                room.showdown_result &&
                primaryWinner &&
                (() => {
                  const winnerPlayer = room.players.find(
                    (pl) => pl.user_id === primaryWinner.user_id,
                  );
                  const updatedBalance = primaryWinner.new_chips ?? winnerPlayer?.chips ?? null;
                  const sidePotWins = room.showdown_result.winners.filter(
                    (w) => w.pot_index > 0 && w.user_id !== primaryWinner.user_id,
                  );
                  return (
                    <div className="poker-showdown-banner mt-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="poker-showdown-avatar" aria-hidden="true">
                            {playerInitials(primaryWinner.player_name)}
                          </span>
                          <div className="min-w-0">
                            <span className="eyebrow flex items-center gap-1.5">
                              <Trophy size={12} className="text-gold" />
                              {room.showdown_result.reason === "fold"
                                ? "VITÓRIA POR DESISTÊNCIA"
                                : "SHOWDOWN · VENCEDOR DA MÃO"}
                            </span>
                            <h2 className="text-base sm:text-lg font-bold text-foreground mt-0.5 truncate">
                              {primaryWinner.player_name.toUpperCase()} VENCEU A MÃO!
                            </h2>
                            <p className="text-xs text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <strong className="text-gold">
                                +{tokenFormat(primaryWinner.amount)} fichas
                              </strong>
                              <span>·</span>
                              <span className="text-foreground font-medium">
                                {primaryWinner.hand_name}
                              </span>
                              {updatedBalance !== null && (
                                <>
                                  <span>·</span>
                                  <span>Saldo: {tokenFormat(updatedBalance)} fichas</span>
                                </>
                              )}
                            </p>
                          </div>
                        </div>

                        {primaryWinner.best_cards.length === 5 && (
                          <div
                            className="poker-showdown-best-cards"
                            aria-label="Cinco cartas vencedoras"
                          >
                            {primaryWinner.best_cards.map((cardId) => (
                              <div key={cardId} className="poker-showdown-mini-card">
                                <PlayingCard id={cardId} interactive3d={false} />
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center gap-2.5 shrink-0">
                          {nextHandSecs !== null && (
                            <span className="text-xs text-muted-foreground">
                              Próxima em{" "}
                              <strong className="text-foreground">{nextHandSecs}s</strong>
                            </span>
                          )}
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => runAction("next_hand")}
                            className="gap-1.5"
                          >
                            <RotateCw size={13} />
                            Próxima mão
                          </Button>
                        </div>
                      </div>

                      {sidePotWins.length > 0 && (
                        <p className="text-[11px] text-muted-foreground mt-2 pt-2 border-t border-border/50">
                          {sidePotWins
                            .map(
                              (w) =>
                                `Pote secundário #${w.pot_index}: ${w.player_name} (+${tokenFormat(w.amount)} fichas · ${w.hand_name})`,
                            )
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                  );
                })()}

              {/* Turn Status Banner (compact single-row strip during active betting streets) */}
              {room.lobby.status === "playing" &&
                room.phase !== "showdown" &&
                room.phase !== "dealer_draw" && (
                  <div
                    className={`turn-banner poker-turn-strip ${
                      isMyTurn && seconds > 0 && seconds <= TURN_CRITICAL_SECONDS
                        ? "is-time-critical"
                        : isMyTurn
                          ? "is-my-turn"
                          : ""
                    }`}
                    role="status"
                    aria-live="polite"
                  >
                    <div className="turn-banner-main">
                      <span className="turn-banner-avatar" aria-hidden="true">
                        {isMyTurn ? (
                          <BellRing size={16} />
                        ) : (
                          playerInitials(activeTurnPlayer?.player_name ?? "JG")
                        )}
                      </span>
                      <div className="turn-banner-copy">
                        <div className="poker-turn-strip-head">
                          <span className="turn-banner-badge">
                            {own?.waiting_next_hand
                              ? "Próx. mão"
                              : own?.folded
                                ? "Desistiu"
                                : own?.all_in
                                  ? "All-in"
                                  : isMyTurn
                                    ? seconds <= TURN_CRITICAL_SECONDS
                                      ? `Sua vez · ${seconds}s`
                                      : "Sua vez"
                                    : "Jogando"}
                          </span>
                          <h2 className="turn-banner-title">
                            {isMyTurn
                              ? actions.canCheck
                                ? "Check ou apostar"
                                : `Faltam ${tokenFormat(actions.callAmount)} para pagar`
                              : activeTurnPlayer
                                ? `${activeTurnPlayer.player_name} está pensando…`
                                : "Avançando rodada…"}
                          </h2>
                        </div>
                        <p className="turn-banner-subtitle hidden sm:block">
                          Aposta atual: {tokenFormat(room.current_bet)} · Pote:{" "}
                          {tokenFormat(room.pot)} fichas
                        </p>
                      </div>
                    </div>
                    <span
                      className={`turn-timer-pill ${
                        seconds <= TURN_CRITICAL_SECONDS
                          ? "is-critical"
                          : seconds <= TURN_WARNING_SECONDS
                            ? "is-warning"
                            : ""
                      }`}
                    >
                      <Clock size={13} />
                      {seconds}s
                    </span>
                  </div>
                )}

              {/* Bottom Player Controls & Hole Cards */}
              {own && !own.abandoned && (
                <section className="poker-player-dock">
                  <div className="poker-own-hand-panel">
                    <div className="poker-own-cards">
                      {own.hand.length === 2 ? (
                        own.hand.map((cardId, idx) => (
                          <div
                            key={cardId}
                            className={`poker-hole-card ${winningCardSet.has(cardId) ? "is-winning-card" : ""}`}
                            style={{ "--hole-idx": idx } as CSSProperties}
                          >
                            <PlayingCard id={cardId} />
                          </div>
                        ))
                      ) : (
                        <div className="text-xs text-muted-foreground px-2 py-3">
                          {own.spectating
                            ? "Espectador"
                            : own.waiting_next_hand
                              ? "Próxima mão…"
                              : "Aguardando cartas…"}
                        </div>
                      )}
                    </div>

                    <div className="poker-own-meta">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Coins size={14} className="text-gold shrink-0" />
                        <span className="text-base font-bold text-foreground leading-none">
                          {tokenFormat(own.chips)}
                        </span>
                        <span className="text-[11px] text-muted-foreground">fichas</span>
                        {(ownIsDealer || ownIsSB || ownIsBB) && (
                          <span className="inline-flex gap-1 ml-0.5">
                            {ownIsDealer && (
                              <span className="poker-role-chip is-dealer is-sm">D</span>
                            )}
                            {ownIsSB && <span className="poker-role-chip is-sb is-sm">SB</span>}
                            {ownIsBB && <span className="poker-role-chip is-bb is-sm">BB</span>}
                          </span>
                        )}
                      </div>
                      {own.hand_bet > 0 && (
                        <span className="text-[11px] text-muted-foreground leading-tight">
                          No pote:{" "}
                          <strong className="text-foreground">{tokenFormat(own.hand_bet)}</strong>
                        </span>
                      )}
                      {ownLiveHand && (
                        <span className="poker-live-hand-pill">
                          <Sparkles size={11} />
                          {ownLiveHand.name}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="poker-controls-panel">
                    <div className="poker-primary-actions">
                      <Button
                        variant="destructive"
                        disabled={busy || !actions.canFold}
                        onClick={() => runAction("fold")}
                        className="poker-act-btn gap-1"
                      >
                        <Hand size={14} />
                        <span>Fold</span>
                      </Button>

                      <Button
                        variant="secondary"
                        disabled={busy || !actions.canCheck}
                        onClick={() => runAction("check")}
                        className="poker-act-btn gap-1"
                      >
                        <Check size={14} />
                        <span>Check</span>
                      </Button>

                      <Button
                        variant="default"
                        disabled={busy || !actions.canCall}
                        onClick={() => runAction("call")}
                        className="poker-act-btn gap-1"
                      >
                        <Coins size={14} />
                        <span>
                          {actions.canCall ? `Call ${tokenFormat(actions.callAmount)}` : "Call"}
                        </span>
                      </Button>

                      <Button
                        variant="outline"
                        disabled={busy || !actions.canAllIn}
                        onClick={() => runAction("all_in")}
                        className="poker-act-btn gap-1 border-gold/50 text-gold hover:bg-gold/15"
                      >
                        <Flame size={14} />
                        <span>All-in</span>
                      </Button>
                    </div>

                    {actions.canBetOrRaise && (
                      <div className="poker-raise-box">
                        <div className="poker-raise-row">
                          <div className="flex items-center gap-1 shrink-0">
                            {[
                              { label: "Mín", val: actions.minTargetBet },
                              {
                                label: "½",
                                title: "Meio pote",
                                val: Math.min(
                                  actions.maxTargetBet,
                                  Math.max(
                                    actions.minTargetBet,
                                    room.current_bet + Math.round(room.pot / 2),
                                  ),
                                ),
                              },
                              {
                                label: "Pote",
                                val: Math.min(
                                  actions.maxTargetBet,
                                  Math.max(actions.minTargetBet, room.current_bet + room.pot),
                                ),
                              },
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                title={preset.title ?? preset.label}
                                className="poker-preset-btn"
                                onClick={() => setBetInput(preset.val)}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <input
                            type="range"
                            aria-label="Definir valor da aposta"
                            min={actions.minTargetBet}
                            max={actions.maxTargetBet}
                            step={Math.max(1, room.lobby.small_blind)}
                            value={Math.min(
                              actions.maxTargetBet,
                              Math.max(actions.minTargetBet, betInput),
                            )}
                            onChange={(e) => setBetInput(Number(e.target.value))}
                            className="poker-bet-slider flex-1 min-w-[90px]"
                          />
                          <Input
                            type="number"
                            aria-label="Valor numérico da aposta"
                            min={actions.minTargetBet}
                            max={actions.maxTargetBet}
                            value={betInput}
                            onChange={(e) => setBetInput(Number(e.target.value))}
                            className="w-20 h-8 text-center text-xs px-1.5"
                          />
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              runAction(actions.isRaise ? "raise" : "bet", {
                                amount: Math.min(
                                  actions.maxTargetBet,
                                  Math.max(actions.minTargetBet, Math.round(betInput)),
                                ),
                              })
                            }
                            className="h-8 px-3 text-xs shrink-0"
                          >
                            {actions.isRaise ? "Raise" : "Bet"}{" "}
                            {tokenFormat(
                              Math.min(
                                actions.maxTargetBet,
                                Math.max(actions.minTargetBet, Math.round(betInput)),
                              ),
                            )}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Compact live action log */}
              {room.event_log.length > 0 && (
                <div className="poker-event-feed mt-4">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Últimas ações na mesa
                  </span>
                  <div className="poker-event-list">
                    {[...room.event_log]
                      .reverse()
                      .slice(0, 6)
                      .map((ev, i) => (
                        <span key={`${ev.at}-${i}`} className="poker-event-item">
                          {ev.text}
                        </span>
                      ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sair da mesa de Poker?</DialogTitle>
            <DialogDescription>
              {room?.lobby.status === "playing" && own && !own.folded && !own.spectating
                ? "Você está com cartas ativas nesta mão. Se sair agora, sua mão será automaticamente descartada (Fold) e as fichas já apostadas permanecem no pote."
                : "Você voltará ao salão de Poker. Se ninguém permanecer na mesa, ela será encerrada."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-3 justify-end">
            <Button variant="outline" onClick={() => setLeaveOpen(false)}>
              Ficar na mesa
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => runAction("leave")}>
              Confirmar saída
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
