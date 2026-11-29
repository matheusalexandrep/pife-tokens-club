import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState, type FormEvent } from "react";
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
} from "lucide-react";
import { AppShell } from "@/components/pife/app-shell";
import { usePlayer } from "@/components/pife/player-context";
import { PlayingCard } from "@/components/pife/playing-card";
import { useLobbyUpdates } from "@/components/pife/realtime";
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
  const [drag, setDrag] = useState<number | null>(null);
  const [leave, setLeave] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [emptySeconds, setEmptySeconds] = useState<number | null>(null);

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
    setHand((previous) => [
      ...previous.filter((c) => next.includes(c)),
      ...next.filter((c) => !previous.includes(c)),
    ]);
    setSelected(null);
  }, [handKey]);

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
          ? Math.max(0, 120 - Math.floor((Date.now() - new Date(room.updated_at).getTime()) / 1000))
          : 120,
      );
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [room?.updated_at, room]);

  async function action(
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
  ) {
    if (!player) return;
    const activeName = (playerNameOverride ?? player.name).trim();
    setBusy(true);
    try {
      const payload: Record<string, string | number | boolean> = {};
      if (selected !== null && (name === "discard" || name === "win" || name === "win_discard")) {
        payload["card"] = selected;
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
  }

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

  function move(target: number) {
    if (drag === null || drag === target) return;
    setHand((h) => {
      const next = h.filter((c) => c !== drag);
      next.splice(next.indexOf(target), 0, drag);
      return next;
    });
    setDrag(null);
  }

  const drawEnabled =
    myTurn &&
    room?.phase === "draw" &&
    room?.lobby.status === "playing" &&
    !own?.abandoned &&
    !ownEliminated &&
    !ownWaiting;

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
  const tableSeats = room
    ? buildOrderedTableSeats(room.players, room.lobby.capacity, room.lobby.status, player?.id)
    : [];

  return (
    <AppShell title="Mesa de Pife">
      <div className="section-heading game-header">
        <Button variant="ghost" onClick={() => navigate({ to: "/" })}>
          <ArrowLeft />
          Salão de jogos
        </Button>
        <div className="flex gap-3 items-center">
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
                  <div className="table-area">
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
                              <Button
                                variant="card"
                                className="card-back"
                                aria-label="Comprar do monte"
                                disabled={!drawEnabled || busy}
                                onClick={() => action("draw")}
                              >
                                <span>♠</span>
                              </Button>
                              <small>MONTE · {room.deck_count} cartas</small>
                            </div>
                            <div className="deck-pile">
                              {room.top_discard !== null ? (
                                <PlayingCard
                                  id={room.top_discard}
                                  onClick={() => {
                                    if (busy) return;
                                    if (drawEnabled) void action("pickup");
                                    else if (canStealWin) void action("win_discard");
                                  }}
                                />
                              ) : (
                                <div className="playing-card bg-secondary" />
                              )}
                              <small>LIXEIRA</small>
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
                                    ? "Sua vez. Compre uma carta."
                                    : "Sua vez. Selecione uma carta para descartar ou clique em Bater."
                                  : `A vez é de ${findName(room.turn_id)}.`}
                      <span className="text-muted-foreground ml-3">
                        <Clock size={12} className="inline mr-1" />
                        {seconds}s
                      </span>
                    </div>
                    {!ownEliminated && !ownWaiting && (
                      <>
                        <div className="hand" aria-label="Suas cartas">
                          {hand.map((c) => (
                            <PlayingCard
                              id={c}
                              key={c}
                              selected={selected === c}
                              onClick={() => setSelected(selected === c ? null : c)}
                              draggable
                              onDragStart={() => setDrag(c)}
                              onDrop={() => move(c)}
                            />
                          ))}
                        </div>
                        <div className="table-controls">
                          <Button
                            variant="outline"
                            disabled={!drawEnabled || busy}
                            onClick={() => action("draw")}
                          >
                            <ArrowDownToLine />
                            Comprar
                          </Button>
                          <Button
                            variant="outline"
                            disabled={!drawEnabled || busy || room.top_discard === null}
                            onClick={() => action("pickup")}
                          >
                            Pegar lixeira
                          </Button>
                          <Button
                            variant="outline"
                            disabled={
                              busy ||
                              !myTurn ||
                              room.phase !== "discard" ||
                              selected === null ||
                              own?.abandoned
                            }
                            onClick={() => action("discard")}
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
