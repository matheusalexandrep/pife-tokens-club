import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import { AppShell } from "@/components/pife/app-shell";
import { useAccount } from "@/components/pife/auth-context";
import { AuthDialog } from "@/components/pife/auth-dialog";
import { PlayingCard } from "@/components/pife/playing-card";
import { useLobbyUpdates } from "@/components/pife/realtime";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { gameAction, roomState } from "@/lib/pife/game.functions";
import { orderCards, playerName, tokenFormat } from "@/lib/pife/types";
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
  const { roomId } = Route.useParams(),
    { user } = useAccount(),
    get = useServerFn(roomState),
    act = useServerFn(gameAction),
    query = useQueryClient(),
    navigate = useNavigate();
  const connected = useLobbyUpdates(roomId);
  const {
    data: room,
    error,
    isPending,
  } = useQuery({
    queryKey: ["room", roomId, user?.id],
    queryFn: () => get({ data: { room: roomId } }),
    enabled: !!user,
    retry: false,
  });
  const [auth, setAuth] = useState(false),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<number | null>(null),
    [hand, setHand] = useState<number[]>([]),
    [drag, setDrag] = useState<number | null>(null),
    [leave, setLeave] = useState(false),
    [seconds, setSeconds] = useState(0);
  const own = room?.players.find((p) => p.user_id === user?.id),
    myTurn = room?.turn_id === user?.id,
    isHost = room?.lobby.host_id === user?.id;
  const previousPlayers = useRef<string[] | null>(null);
  const memberKey =
    room?.players
      .filter((p) => !p.abandoned)
      .map((p) => p.user_id)
      .join(",") ?? "";
  useEffect(() => {
    if (!room) return;
    const current = memberKey ? memberKey.split(",") : [];
    if (previousPlayers.current) {
      for (const id of current) {
        if (id !== user?.id && !previousPlayers.current.includes(id))
          toast.success(`${playerName(id)} entrou na sala.`);
      }
      for (const id of previousPlayers.current) {
        if (id !== user?.id && !current.includes(id)) toast.info(`${playerName(id)} saiu da sala.`);
      }
    }
    previousPlayers.current = current;
  }, [memberKey, user?.id]);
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
    const tick = () =>
      setSeconds(
        room
          ? Math.max(0, 120 - Math.floor((Date.now() - new Date(room.updated_at).getTime()) / 1000))
          : 120,
      );
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [room?.updated_at]);
  async function action(
    name: "start" | "draw" | "pickup" | "discard" | "win" | "leave" | "timeout" | "join",
  ) {
    setBusy(true);
    try {
      await act({
        data: {
          action: name,
          room: roomId,
          ...(selected !== null ? { payload: { card: selected } } : {}),
        },
      });
      await Promise.all([
        query.invalidateQueries({ queryKey: ["room", roomId] }),
        query.invalidateQueries({ queryKey: ["account"] }),
      ]);
      if (name === "leave") await navigate({ to: "/" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível realizar a jogada.");
    } finally {
      setBusy(false);
    }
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
    myTurn && room?.phase === "draw" && room?.lobby.status === "playing" && !own?.abandoned;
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
      {!user ? (
        <div className="empty-state">
          <Users />
          <h2 className="text-xl text-foreground mb-3">Seu lugar na mesa está esperando.</h2>
          <Button onClick={() => setAuth(true)}>Entrar para jogar</Button>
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
            <div className="flex items-start justify-between gap-5">
              <div>
                <span className="eyebrow">
                  {room.lobby.private ? "MESA PRIVADA" : "MESA PÚBLICA"}
                </span>
                <h1 className="page-title mt-2">{room.lobby.name}</h1>
                <p className="text-xs text-muted-foreground">
                  {room.lobby.capacity} jogadores · Bater com {room.lobby.win_cards} cartas ·
                  Entrada: {tokenFormat(room.lobby.entry)} tokens
                </p>
              </div>
              <div className="wallet-chip">
                <Coins size={17} />
                <strong>
                  {tokenFormat(
                    room.lobby.status === "waiting"
                      ? room.lobby.entry * room.lobby.capacity
                      : room.pot,
                  )}
                </strong>
                <span className="text-muted-foreground">prêmio</span>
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
            {room.lobby.status === "finished" ? (
              <>
                <div className="winner-banner">
                  <Trophy className="mx-auto" size={42} />
                  <h2>
                    {room.winner_id === user.id
                      ? "Você ganhou!"
                      : `${playerName(room.winner_id ?? "")} venceu!`}
                  </h2>
                  <p>Prêmio: {tokenFormat(room.pot)} tokens</p>
                </div>
                <div className="reveal">
                  {room.revealed.map((group, i) => (
                    <div key={i} className="reveal-group">
                      {group.map((id) => (
                        <PlayingCard id={id} key={id} />
                      ))}
                    </div>
                  ))}
                </div>
                <div className="space-y-6 mt-8">
                  {room.players.map((p) => (
                    <section key={p.user_id}>
                      <h3 className="text-xs text-muted-foreground text-center mb-3">
                        {p.user_id === user.id ? "Sua mão" : playerName(p.user_id)}
                        {p.abandoned ? " · Abandonou" : ""}
                      </h3>
                      <div className="hand">
                        {p.hand.map((c) => (
                          <PlayingCard key={c} id={c} />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
                <div className="text-center mt-7">
                  <Button onClick={() => navigate({ to: "/" })}>
                    Voltar ao salão
                    <ArrowLeft />
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="table-area">
                  <div className="opponents">
                    {Array.from({ length: room.lobby.capacity }, (_, seat) => {
                      const p = room.players.find((x) => x.seat === seat);
                      return (
                        <div
                          className={`player-slot ${p?.user_id === room.turn_id ? "current" : ""}`}
                          key={seat}
                        >
                          <span className="avatar">
                            {p ? p.user_id.slice(0, 2).toUpperCase() : <Users size={19} />}
                          </span>
                          <p>
                            {p
                              ? p.user_id === user.id
                                ? "Você"
                                : playerName(p.user_id)
                              : "Lugar livre"}
                          </p>
                          <small>
                            {p
                              ? `${p.points} pontos${p.abandoned ? " · Saiu" : ""}`
                              : "Aguardando…"}
                          </small>
                          {p && room.lobby.status === "playing" && (
                            <p className="text-muted-foreground">{p.card_count} cartas</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {room.lobby.status === "waiting" ? (
                    <div className="waiting-message">
                      <h2>Boas partidas começam com companhia.</h2>
                      <p>
                        {room.lobby.player_count}/{room.lobby.capacity} jogadores na mesa.
                      </p>
                      {isHost ? (
                        <Button
                          className="mt-6"
                          disabled={busy || room.lobby.player_count !== room.lobby.capacity}
                          onClick={() => action("start")}
                        >
                          {room.lobby.player_count !== room.lobby.capacity
                            ? "Aguardando jogadores"
                            : "Iniciar partida"}
                          <ArrowRightIcon />
                        </Button>
                      ) : (
                        <p className="mt-6">O anfitrião vai iniciar a rodada.</p>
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
                                if (drawEnabled && !busy) void action("pickup");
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
                        {tokenFormat(room.pot)} tokens na mesa
                      </div>
                    </>
                  )}
                </div>
                {room.lobby.status === "playing" && (
                  <>
                    <div className="turn-label">
                      {own?.abandoned
                        ? "Você saiu desta partida."
                        : myTurn
                          ? room.phase === "draw"
                            ? "Sua vez. Compre uma carta."
                            : "Sua vez. Selecione uma carta para descartar."
                          : `A vez é de ${playerName(room.turn_id ?? "")}.`}
                      <span className="text-muted-foreground ml-3">
                        <Clock size={12} className="inline mr-1" />
                        {seconds}s
                      </span>
                    </div>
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
                        disabled={
                          busy ||
                          !myTurn ||
                          room.phase !== "discard" ||
                          own?.abandoned ||
                          (room.lobby.win_cards === 9 && selected === null)
                        }
                        onClick={() => action("win")}
                      >
                        <Trophy />
                        Bater
                      </Button>
                    </div>
                    {seconds === 0 && !own?.abandoned && (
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
      <AuthDialog open={auth} onOpenChange={setAuth} />
      <Dialog open={leave} onOpenChange={setLeave}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sair da sala?</DialogTitle>
            <DialogDescription>
              {room?.lobby.status === "playing"
                ? "Ao abandonar a partida, sua entrada não será devolvida."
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
