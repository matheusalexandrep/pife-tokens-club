import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import {
  Plus,
  ArrowRight,
  Coins,
  Users,
  SlidersHorizontal,
  KeyRound,
  Spade,
  Heart,
  Diamond,
  ShieldCheck,
  Search,
  Lock,
  UserRound,
  Check,
  BarChart3,
  ArrowLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppShell } from "@/components/pife/app-shell";
import { usePlayer } from "@/components/pife/player-context";
import { NameDialog } from "@/components/pife/name-dialog";
import { PokerLobbyDialog } from "@/components/poker/poker-dialogs";
import { usePokerUpdates } from "@/components/poker/realtime";
import { publicPokerLobbies, pokerAction } from "@/lib/poker/poker.functions";
import { isPokerLobbyVisible, POKER_CAPACITIES } from "@/lib/poker/types";
import { tokenFormat } from "@/lib/pife/types";
import { toast } from "sonner";

const pokerLobbiesQuery = queryOptions({
  queryKey: ["poker-lobbies"],
  queryFn: () => publicPokerLobbies(),
  staleTime: 10000,
});

export const Route = createFileRoute("/poker/")({
  head: () => ({
    meta: [
      { title: "Poker Texas Hold'em — Pife Club" },
      {
        name: "description",
        content:
          "Jogue Poker Texas Hold'em multiplayer em tempo real com fichas virtuais, blinds configuráveis e potes secundários.",
      },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(pokerLobbiesQuery),
  component: PokerLobbyPage,
});

type PendingAction = { type: "create" | "invite" } | { type: "join"; roomId: string } | null;

function PokerLobbyPage() {
  usePokerUpdates();
  const { data: publicRooms } = useSuspenseQuery(pokerLobbiesQuery);
  const { player, hasName, setName } = usePlayer();
  const [nameInput, setNameInput] = useState("");
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [dialog, setDialog] = useState<"create" | "invite" | null>(null);
  const [tab, setTab] = useState("all");
  const [capacity, setCapacity] = useState("all");
  const [busy, setBusy] = useState<string | null>(null);
  const act = useServerFn(pokerAction);
  const navigate = useNavigate();
  const query = useQueryClient();

  const rooms = publicRooms.filter(
    (r) =>
      isPokerLobbyVisible(r) &&
      (tab !== "public" || !r.private) &&
      (tab !== "private" || r.private) &&
      (capacity === "all" || r.capacity === Number(capacity)),
  );

  async function joinRoom(id: string, playerNameOverride?: string) {
    const activeName = (playerNameOverride ?? player?.name ?? "").trim();
    if (!player || activeName.length < 2) {
      setPendingAction({ type: "join", roomId: id });
      setNameDialogOpen(true);
      return;
    }
    setBusy(id);
    try {
      await act({
        data: {
          action: "join",
          room: id,
          player_id: player.id,
          player_secret: player.secret,
          payload: { player_name: activeName },
        },
      });
      await query.invalidateQueries({ queryKey: ["poker-lobbies"] });
      await navigate({ to: "/poker/sala/$roomId", params: { roomId: id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível entrar na mesa.");
    } finally {
      setBusy(null);
    }
  }

  function openDialog(mode: "create" | "invite") {
    if (!hasName) {
      setPendingAction({ type: mode });
      setNameDialogOpen(true);
      return;
    }
    setDialog(mode);
  }

  function handleInlineNameSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const clean = nameInput.trim();
    if (clean.length < 2) {
      toast.error("Digite um nome com pelo menos 2 caracteres.");
      return;
    }
    setName(clean);
    setNameInput("");
    toast.success(`Pronto para o Texas Hold'em, ${clean}!`);
  }

  function handleNameSaved(savedName: string) {
    const next = pendingAction;
    setPendingAction(null);
    if (!next) return;
    if (next.type === "join") {
      void joinRoom(next.roomId, savedName);
    } else {
      setDialog(next.type);
    }
  }

  return (
    <AppShell title="Poker Texas Hold'em">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={14} />
          Voltar à seleção de jogos
        </Link>
        <Link to="/poker/historico">
          <Button variant="outline" size="sm" className="gap-2">
            <BarChart3 size={14} />
            Histórico e estatísticas
          </Button>
        </Link>
      </div>

      <section className="hero-band poker-hero-band">
        <img
          className="hero-image"
          src="/pife-table.jpg"
          alt="Mesa de Poker Texas Hold'em com cartas e fichas virtuais"
        />
        <div className="hero-copy">
          <span className="eyebrow">TEXAS HOLD&apos;EM MULTIPLAYER</span>
          <h1>
            Poker Hold&apos;em.
            <br />
            Aposte suas fichas.
          </h1>
          <p>
            Baralho de 52 cartas, Dealer rotativo, Small e Big Blind, Side Pots automáticos e
            Showdown oficial — com fichas 100% virtuais e gratuitas.
          </p>
          {!hasName ? (
            <form onSubmit={handleInlineNameSubmit} className="flex flex-wrap gap-2 max-w-sm mb-4">
              <Input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                minLength={2}
                maxLength={24}
                placeholder="Digite seu nome para jogar"
                aria-label="Seu nome"
                className="flex-1 min-w-[180px] bg-card/90"
                required
              />
              <Button type="submit" variant="secondary" className="h-10">
                <Check size={15} />
                Confirmar
              </Button>
            </form>
          ) : (
            <div className="flex items-center gap-2 text-xs text-muted-foreground mb-4">
              <UserRound size={14} className="text-primary" />
              <span>
                Jogando como <strong className="text-foreground">{player?.name}</strong>
              </span>
              <button
                type="button"
                className="text-primary underline underline-offset-4 ml-1"
                onClick={() => setNameDialogOpen(true)}
              >
                alterar
              </button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => openDialog("create")} className="h-10">
              <Plus size={16} />
              Criar mesa de Poker
            </Button>
            <Button variant="outline" onClick={() => openDialog("invite")} className="h-10">
              <KeyRound size={15} />
              Tenho um convite
            </Button>
          </div>
          <div className="hero-meta">
            <ShieldCheck size={13} />
            Mesma conta · Fichas 100% virtuais · Sem dinheiro real.
          </div>
        </div>
      </section>

      <section>
        <div className="section-heading">
          <div>
            <div className="flex items-center gap-4">
              <h2>Mesas de Poker abertas</h2>
              <span className="room-count">{rooms.length} mesas</span>
            </div>
            <p>Escolha uma mesa pública ou entre por código de convite.</p>
          </div>
          <Link to="/poker/historico">
            <Button variant="outline" className="h-10 gap-2">
              <BarChart3 size={15} />
              Meu histórico
            </Button>
          </Link>
        </div>

        <div className="filters">
          <div className="segment">
            {[
              { id: "all", label: "Todas as mesas" },
              { id: "public", label: "Públicas" },
              { id: "private", label: "Privadas" },
            ].map((t) => (
              <Button
                key={t.id}
                variant="ghost"
                onClick={() => setTab(t.id)}
                className={tab === t.id ? "selected" : ""}
              >
                {t.label}
                {t.id === "private" && <Lock size={12} />}
              </Button>
            ))}
          </div>
          <div className="filter-selects flex items-center gap-2">
            <SlidersHorizontal size={15} className="text-muted-foreground hidden sm:block" />
            <select
              aria-label="Filtrar por jogadores"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            >
              <option value="all">Todos os tamanhos</option>
              {POKER_CAPACITIES.map((count) => (
                <option key={count} value={String(count)}>
                  Até {count} jogadores
                </option>
              ))}
            </select>
          </div>
        </div>

        {rooms.length ? (
          <div className="rooms-grid">
            {rooms.map((r, i) => {
              const Icon = [Spade, Heart, Diamond][i % 3] ?? Spade;
              const freeSeats = Math.max(0, r.capacity - r.player_count);
              return (
                <article className="room-card" key={r.id}>
                  <div className="room-card-top">
                    <div
                      className={`table-icon ${i % 3 === 1 ? "coral" : i % 3 === 2 ? "gold" : ""}`}
                    >
                      <Icon size={23} />
                    </div>
                    <span className="room-status">
                      <span className="status-dot" />
                      {r.status === "playing" ? "Em jogo" : "Aguardando jogadores"}
                    </span>
                  </div>
                  <h3>{r.name}</h3>
                  <p className="room-description">
                    Texas Hold&apos;em
                    <span className="mx-2">·</span>
                    {freeSeats === 0
                      ? "Mesa lotada"
                      : `${freeSeats} ${freeSeats === 1 ? "vaga livre" : "vagas livres"}`}
                  </p>
                  <div className="room-money">
                    <div>
                      <small>FICHAS INICIAIS</small>
                      <strong>
                        <Coins />
                        {tokenFormat(r.starting_chips)}
                      </strong>
                    </div>
                    <div>
                      <small>BLINDS (SB / BB)</small>
                      <strong className="text-gold">
                        {tokenFormat(r.small_blind)} / {tokenFormat(r.big_blind)}
                      </strong>
                    </div>
                  </div>
                  <div className="room-card-bottom">
                    <div>
                      <div className="seats">
                        {Array.from({ length: r.capacity }, (_, j) => (
                          <span className={`seat ${j < r.player_count ? "filled" : ""}`} key={j}>
                            {j < r.player_count ? <Users size={11} /> : <Plus size={10} />}
                          </span>
                        ))}
                      </div>
                      <p className="room-players">
                        {r.player_count}/{r.capacity} jogadores
                      </p>
                    </div>
                    <Button
                      className="room-join"
                      variant={r.player_count >= r.capacity ? "secondary" : "outline"}
                      disabled={busy === r.id}
                      onClick={() => joinRoom(r.id)}
                    >
                      {busy === r.id
                        ? "Entrando…"
                        : r.status === "playing" && freeSeats > 0
                          ? "Sentar na mesa"
                          : freeSeats === 0
                            ? "Voltar"
                            : "Entrar"}
                      <ArrowRight size={14} />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <Search size={28} />
            <h3 className="text-foreground mb-2">Nenhuma mesa de Poker ativa agora</h3>
            <p>Crie a primeira mesa de Texas Hold&apos;em ou entre com um código de convite!</p>
            <div className="flex flex-wrap items-center justify-center gap-3 mt-5">
              <Button onClick={() => openDialog("create")}>
                <Plus size={15} />
                Criar mesa de Poker
              </Button>
              <Button variant="outline" onClick={() => openDialog("invite")}>
                <KeyRound size={15} />
                Inserir convite
              </Button>
            </div>
          </div>
        )}
      </section>

      <footer className="bottom-note">
        <span className="flex gap-2 items-center">
          <ShieldCheck size={13} />
          Fichas exclusivamente virtuais e gratuitas — apenas diversão e estratégia.
        </span>
        <span>Baralho de 52 cartas · Texas Hold&apos;em oficial</span>
      </footer>

      <NameDialog
        open={nameDialogOpen}
        onOpenChange={(v) => {
          setNameDialogOpen(v);
          if (!v) setPendingAction(null);
        }}
        onSaved={handleNameSaved}
        submitLabel={pendingAction ? "Continuar" : "Salvar nome"}
      />
      <PokerLobbyDialog mode={dialog} onClose={() => setDialog(null)} />
    </AppShell>
  );
}
