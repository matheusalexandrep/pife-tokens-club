import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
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
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppShell, usePlayerData } from "@/components/pife/app-shell";
import { useAccount } from "@/components/pife/auth-context";
import { AuthDialog } from "@/components/pife/auth-dialog";
import { LobbyDialog } from "@/components/pife/lobby-dialogs";
import { useLobbyUpdates } from "@/components/pife/realtime";
import { publicLobbies, gameAction } from "@/lib/pife/game.functions";
import { tokenFormat } from "@/lib/pife/types";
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
        content: "Escolha sua mesa de Pife, crie uma sala com amigos e jogue com tokens virtuais.",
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
function Index() {
  useLobbyUpdates();
  const { data: publicRooms } = useSuspenseQuery(lobbiesQuery),
    { data: account } = usePlayerData(),
    { user } = useAccount();
  const [auth, setAuth] = useState(false),
    [dialog, setDialog] = useState<"create" | "invite" | null>(null),
    [tab, setTab] = useState("all"),
    [entry, setEntry] = useState("all"),
    [capacity, setCapacity] = useState("all"),
    [busy, setBusy] = useState<string | null>(null);
  const act = useServerFn(gameAction),
    navigate = useNavigate(),
    query = useQueryClient();
  const rooms = (account?.rooms ?? publicRooms).filter(
    (r) =>
      (tab !== "free" || r.entry === 0) &&
      (tab !== "private" || r.private) &&
      (entry === "all" ||
        (entry === "0"
          ? r.entry === 0
          : entry === "100"
            ? r.entry > 0 && r.entry <= 100
            : r.entry > 100)) &&
      (capacity === "all" || r.capacity === Number(capacity)),
  );
  async function join(id: string) {
    if (!user) {
      setAuth(true);
      return;
    }
    setBusy(id);
    try {
      await act({ data: { action: "join", room: id } });
      await query.invalidateQueries({ queryKey: ["account"] });
      await navigate({ to: "/sala/$roomId", params: { roomId: id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setBusy(null);
    }
  }
  function open(mode: "create" | "invite") {
    if (!user) setAuth(true);
    else setDialog(mode);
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
          <p>Um bom jogo fica ainda melhor em boa companhia. Escolha sua mesa e entre na rodada.</p>
          <Button onClick={() => open("create")} className="h-10">
            <Plus size={16} />
            Criar minha sala
          </Button>
          <div className="hero-meta">
            <ShieldCheck size={13} />
            100% diversão. Tokens sempre virtuais.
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
          <Button variant="outline" className="create-button h-10" onClick={() => open("invite")}>
            <KeyRound size={15} />
            Tenho um convite
          </Button>
        </div>
        <div className="filters">
          <div className="segment">
            {[
              { id: "all", label: "Todas as salas" },
              { id: "free", label: "Gratuitas" },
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
              aria-label="Filtrar por entrada"
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
            >
              <option value="all">Todas as entradas</option>
              <option value="0">Sem entrada</option>
              <option value="100">Até 100 tokens</option>
              <option value="high">Acima de 100</option>
            </select>
            <select
              aria-label="Filtrar por jogadores"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            >
              <option value="all">Todos os jogadores</option>
              <option value="2">2 jogadores</option>
              <option value="3">3 jogadores</option>
              <option value="4">4 jogadores</option>
            </select>
          </div>
        </div>
        {rooms.length ? (
          <div className="rooms-grid">
            {rooms.map((r, i) => {
              const Icon = [Spade, Club, Diamond][i % 3] ?? Spade;
              return (
                <article className="room-card" key={r.id}>
                  <div className="room-card-top">
                    <div
                      className={`table-icon ${i % 3 === 1 ? "gold" : i % 3 === 2 ? "coral" : ""}`}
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
                    {r.private ? "Sala privada" : "Pife clássico"}
                    <span className="mx-2">·</span>Bater com {r.win_cards} cartas
                  </p>
                  <div className="room-money">
                    <div>
                      <small>ENTRADA</small>
                      <strong>
                        {r.entry === 0 ? (
                          <span className="text-primary">Gratuita</span>
                        ) : (
                          <>
                            <Coins />
                            {tokenFormat(r.entry)}
                            <span className="text-xs text-muted-foreground font-normal">
                              tokens
                            </span>
                          </>
                        )}
                      </strong>
                    </div>
                    <div>
                      <small>PRÊMIO TOTAL</small>
                      <strong className="text-gold">
                        <Coins />
                        {tokenFormat(r.entry * r.capacity)}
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
                      variant={r.status === "playing" ? "secondary" : "outline"}
                      disabled={busy === r.id}
                      onClick={() => join(r.id)}
                    >
                      {busy === r.id ? "Entrando…" : r.status === "playing" ? "Voltar" : "Entrar"}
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
            <h3 className="text-foreground mb-2">Nenhuma mesa por aqui</h3>
            <p>Escolha outros filtros ou crie a sua sala.</p>
            {tab === "private" && (
              <Button className="mt-5" variant="outline" onClick={() => open("invite")}>
                <KeyRound />
                Inserir convite
              </Button>
            )}
          </div>
        )}
      </section>
      <footer className="bottom-note">
        <span className="flex gap-2 items-center">
          <ShieldCheck size={13} />
          Os tokens não podem ser comprados ou convertidos em dinheiro.
        </span>
        <span>2 baralhos · Sem curingas · Boas partidas</span>
      </footer>
      <AuthDialog open={auth} onOpenChange={setAuth} />
      <LobbyDialog mode={dialog} onClose={() => setDialog(null)} />
    </AppShell>
  );
}
