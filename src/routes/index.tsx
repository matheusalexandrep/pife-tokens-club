import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Plus,
  ArrowRight,
  Coins,
  Users,
  SlidersHorizontal,
  KeyRound,
  Spade,
  Club,
  Diamond,
  ShieldCheck,
  Search,
  Lock,
  UserRound,
  Check,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppShell } from "@/components/pife/app-shell";
import { usePlayer } from "@/components/pife/player-context";
import { NameDialog } from "@/components/pife/name-dialog";
import { LobbyDialog } from "@/components/pife/lobby-dialogs";
import { useLobbyUpdates } from "@/components/pife/realtime";
import { publicLobbies, gameAction } from "@/lib/pife/game.functions";
import {
  isLobbyVisible,
  LOBBY_CAPACITIES,
  lobbyEmptyRemainingSeconds,
  lobbyLossPenalty,
  lobbyMatchTokens,
  tokenFormat,
} from "@/lib/pife/types";
import tableAsset from "@/assets/pife-table.asset.json";
import { toast } from "sonner";

const lobbiesQuery = queryOptions({
  queryKey: ["lobbies"],
  queryFn: () => publicLobbies(),
  staleTime: 10000,
});

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Pife Club — Salão de jogos" },
      {
        name: "description",
        content:
          "Escolha sua mesa de Pife, informe seu nome e jogue com tokens definidos por partida.",
      },
      { property: "og:title", content: "Pife Club — Salão de jogos" },
      {
        property: "og:description",
        content: "Boas cartas. Boa companhia. Encontre sua próxima mesa de Pife.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(lobbiesQuery),
  component: Index,
});

type PendingAction = { type: "create" | "invite" } | { type: "join"; roomId: string } | null;

function Index() {
  useLobbyUpdates();
  const { data: publicRooms } = useSuspenseQuery(lobbiesQuery);
  const { player, hasName, setName } = usePlayer();
  const [nameInput, setNameInput] = useState("");
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [dialog, setDialog] = useState<"create" | "invite" | null>(null);
  const [tab, setTab] = useState("all");
  const [winRule, setWinRule] = useState("all");
  const [capacity, setCapacity] = useState("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [localEmptySince, setLocalEmptySince] = useState<Record<string, string>>({});
  const previousCounts = useRef<Map<string, number>>(new Map());
  const act = useServerFn(gameAction);
  const navigate = useNavigate();
  const query = useQueryClient();

  useEffect(() => {
    const nowIso = new Date().toISOString();
    let changed = false;
    const next: Record<string, string> = {};
    for (const r of publicRooms) {
      const prev = previousCounts.current.get(r.id);
      if (r.player_count === 0 && !r.empty_since) {
        if (prev !== undefined && prev > 0) {
          next[r.id] = nowIso;
          changed = true;
        }
      }
      previousCounts.current.set(r.id, r.player_count);
    }
    setLocalEmptySince((current) => {
      const updated: Record<string, string> = { ...current };
      let dirty = changed;
      for (const r of publicRooms) {
        const emptyTimestamp = next[r.id];
        if (r.player_count > 0 && updated[r.id]) {
          delete updated[r.id];
          dirty = true;
        } else if (emptyTimestamp && !updated[r.id]) {
          updated[r.id] = emptyTimestamp;
          dirty = true;
        }
      }
      return dirty ? updated : current;
    });
  }, [publicRooms]);

  const enrichedRooms = useMemo(
    () =>
      publicRooms.map((r) =>
        r.player_count === 0 && !r.empty_since && localEmptySince[r.id]
          ? { ...r, empty_since: localEmptySince[r.id] ?? null }
          : r,
      ),
    [publicRooms, localEmptySince],
  );

  const hasEmptyCounting = enrichedRooms.some(
    (r) => r.player_count === 0 && isLobbyVisible(r, now),
  );

  useEffect(() => {
    if (!hasEmptyCounting) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasEmptyCounting]);

  const rooms = enrichedRooms.filter(
    (r) =>
      isLobbyVisible(r, now) &&
      (tab !== "public" || !r.private) &&
      (tab !== "private" || r.private) &&
      (winRule === "all" || r.win_cards === Number(winRule)) &&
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
      await query.invalidateQueries({ queryKey: ["lobbies"] });
      await navigate({ to: "/sala/$roomId", params: { roomId: id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setBusy(null);
    }
  }

  function openLobbyDialog(mode: "create" | "invite") {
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
    toast.success(`Pronto para jogar, ${clean}!`);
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
    <AppShell>
      <section className="hero-band">
        <img
          className="hero-image"
          src={tableAsset.url}
          alt="Cartas de Pife e fichas sobre uma mesa verde"
        />
        <div className="hero-copy">
          <span className="eyebrow">O SEU CLUBE DE CARTAS ONLINE</span>
          <h1>
            Pife Club.
            <br />A mesa está aberta.
          </h1>
          <p>
            Sem cadastro e sem senha. Coloque seu nome, escolha os tokens da partida e comece a
            rodada.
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
            <Button onClick={() => openLobbyDialog("create")} className="h-10">
              <Plus size={16} />
              Criar minha sala
            </Button>
          </div>
          <div className="hero-meta">
            <ShieldCheck size={13} />
            Sem login · Tokens definidos por partida.
          </div>
        </div>
      </section>
      <section>
        <div className="section-heading">
          <div>
            <div className="flex items-center gap-12">
              <h2>Encontre sua mesa</h2>
              <span className="room-count">{rooms.length} salas</span>
            </div>
            <p>Uma nova rodada, novos encontros.</p>
          </div>
          <Button
            variant="outline"
            className="create-button h-10"
            onClick={() => openLobbyDialog("invite")}
          >
            <KeyRound size={15} />
            Tenho um convite
          </Button>
        </div>
        <div className="filters">
          <div className="segment">
            {[
              { id: "all", label: "Todas as salas" },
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
              aria-label="Filtrar por regra de vitória"
              value={winRule}
              onChange={(e) => setWinRule(e.target.value)}
            >
              <option value="all">Todas as regras</option>
              <option value="9">Bater com 9 cartas</option>
              <option value="10">Bater com 10 cartas</option>
            </select>
            <select
              aria-label="Filtrar por jogadores"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            >
              <option value="all">Todos os jogadores</option>
              {LOBBY_CAPACITIES.map((count) => (
                <option key={count} value={String(count)}>
                  {count} jogadores
                </option>
              ))}
            </select>
          </div>
        </div>
        {rooms.length ? (
          <div className="rooms-grid">
            {rooms.map((r, i) => {
              const Icon = [Spade, Club, Diamond][i % 3] ?? Spade;
              const matchTokens = lobbyMatchTokens(r);
              const lossPenalty = lobbyLossPenalty(r);
              const emptyRemaining = lobbyEmptyRemainingSeconds(r, now);
              return (
                <article className="room-card" key={r.id}>
                  <div className="room-card-top">
                    <div
                      className={`table-icon ${i % 3 === 1 ? "gold" : i % 3 === 2 ? "coral" : ""}`}
                    >
                      <Icon size={23} />
                    </div>
                    <span className="room-status">
                      {emptyRemaining !== null ? (
                        <>
                          <Clock size={12} className="text-gold shrink-0" />
                          <span className="text-gold">Vazia · some em {emptyRemaining}s</span>
                        </>
                      ) : (
                        <>
                          <span className="status-dot" />
                          {r.status === "playing" ? "Em jogo" : "Aguardando jogadores"}
                        </>
                      )}
                    </span>
                  </div>
                  <h3>{r.name}</h3>
                  <p className="room-description">
                    {r.private ? "Sala privada" : "Pife clássico"}
                    <span className="mx-2">·</span>Bater com {r.win_cards} cartas
                  </p>
                  <div className="room-money">
                    <div>
                      <small>TOKENS DA PARTIDA</small>
                      <strong>
                        <Coins />
                        {tokenFormat(matchTokens)}
                        <span className="text-xs text-muted-foreground font-normal">tokens</span>
                      </strong>
                    </div>
                    <div>
                      <small>POR VITÓRIA</small>
                      <strong className="text-gold">-{tokenFormat(lossPenalty)}</strong>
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
                      variant={
                        r.status === "playing" && r.player_count >= r.capacity
                          ? "secondary"
                          : "outline"
                      }
                      disabled={busy === r.id}
                      onClick={() => joinRoom(r.id)}
                    >
                      {busy === r.id
                        ? "Entrando…"
                        : r.status === "playing"
                          ? r.player_count < r.capacity
                            ? "Entrar na fila"
                            : "Voltar"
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
            <h3 className="text-foreground mb-2">Nenhuma mesa ativa por aqui</h3>
            <p>Apenas salas com jogadores aparecem no salão. Crie uma sala para começar!</p>
            <div className="flex flex-wrap justify-center gap-2 mt-5">
              <Button onClick={() => openLobbyDialog("create")}>
                <Plus size={15} />
                Criar minha sala
              </Button>
              {tab === "private" && (
                <Button variant="outline" onClick={() => openLobbyDialog("invite")}>
                  <KeyRound />
                  Inserir convite
                </Button>
              )}
            </div>
          </div>
        )}
      </section>
      <footer className="bottom-note">
        <span className="flex gap-2 items-center">
          <ShieldCheck size={13} />
          Os tokens valem apenas dentro de cada partida.
        </span>
        <span>2 baralhos · Sem curingas · Boas partidas</span>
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
      <LobbyDialog mode={dialog} onClose={() => setDialog(null)} />
    </AppShell>
  );
}
