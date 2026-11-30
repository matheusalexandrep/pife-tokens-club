import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Trophy,
  Coins,
  TrendingUp,
  Layers,
  Award,
  Sparkles,
  Play,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/pife/app-shell";
import { usePlayer } from "@/components/pife/player-context";
import { Button } from "@/components/ui/button";
import { clearLocalPokerStats, readLocalPokerStats } from "@/lib/poker/local-history";
import type { PokerStatsSummary } from "@/lib/poker/types";
import { cardInfo, tokenFormat } from "@/lib/pife/types";
import { toast } from "sonner";

export const Route = createFileRoute("/poker/historico")({
  head: () => ({
    meta: [
      { title: "Histórico de Poker — Pife Club" },
      {
        name: "description",
        content:
          "Acompanhe suas estatísticas locais de Poker Texas Hold'em: mãos jogadas, vitórias, maior pote e melhores combinações.",
      },
    ],
  }),
  component: PokerHistoryPage,
});

function MiniCardBadge({ id }: { id: number }) {
  const info = cardInfo(id);
  return (
    <span className={`poker-mini-card-pill ${info.red ? "is-red" : ""}`}>
      {info.label}
      {info.symbol}
    </span>
  );
}

function PokerHistoryPage() {
  const { player, ready } = usePlayer();
  const [stats, setStats] = useState<PokerStatsSummary | null>(null);

  useEffect(() => {
    if (!ready || !player?.id) return;
    setStats(readLocalPokerStats(player.id));
  }, [player?.id, ready]);

  const winRate =
    stats && stats.total_hands > 0 ? Math.round((stats.hands_won / stats.total_hands) * 100) : 0;
  const maxComboWins = Math.max(1, ...(stats?.top_combinations.map((c) => c.wins) ?? [1]));

  function handleClear() {
    if (!player?.id) return;
    clearLocalPokerStats(player.id);
    setStats(readLocalPokerStats(player.id));
    toast.success("Histórico local de Poker limpo.");
  }

  return (
    <AppShell title="Histórico de Poker">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/poker"
          className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={14} />
          Voltar às mesas de Poker
        </Link>
        <div className="flex items-center gap-2">
          {stats && stats.total_hands > 0 && (
            <Button variant="outline" size="sm" onClick={handleClear} className="gap-1.5">
              <Trash2 size={14} />
              Limpar histórico
            </Button>
          )}
          <Link to="/poker">
            <Button size="sm" className="gap-2">
              <Play size={14} />
              Jogar Poker agora
            </Button>
          </Link>
        </div>
      </div>

      <span className="eyebrow">ESTATÍSTICAS LOCAIS DE TEXAS HOLD&apos;EM</span>
      <h1 className="page-title">Histórico de Poker</h1>
      <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
        Estatísticas independentes do Pife para{" "}
        <strong className="text-foreground">{player?.name || "Visitante"}</strong> — salvas apenas
        neste navegador (nenhum histórico de partidas é acumulado no banco de dados).
      </p>

      {!ready || !stats ? (
        <div className="empty-state mt-8">Carregando seu histórico de Poker…</div>
      ) : stats.total_hands === 0 ? (
        <div className="empty-state mt-8">
          <Trophy size={30} />
          <h2 className="text-foreground text-lg mt-2 mb-1">Nenhuma mão registrada ainda</h2>
          <p className="text-xs max-w-md mx-auto">
            Jogue sua primeira partida de Poker Texas Hold&apos;em para acompanhar mãos vencidas,
            maior pote e combinações favoritas neste dispositivo.
          </p>
          <Link to="/poker" className="mt-5 inline-block">
            <Button>Ir para o salão de Poker</Button>
          </Link>
        </div>
      ) : (
        <>
          <div className="poker-stats-grid mt-7">
            <div className="poker-stat-card">
              <span className="poker-stat-label">
                <Layers size={14} /> Mãos jogadas
              </span>
              <strong>{tokenFormat(stats.total_hands)}</strong>
              <small>Taxa de vitória: {winRate}%</small>
            </div>
            <div className="poker-stat-card is-accent">
              <span className="poker-stat-label">
                <Trophy size={14} /> Mãos vencidas
              </span>
              <strong>{tokenFormat(stats.hands_won)}</strong>
              <small>{tokenFormat(stats.hands_lost)} mãos perdidas</small>
            </div>
            <div className="poker-stat-card is-gold">
              <span className="poker-stat-label">
                <Award size={14} /> Maior pote vencido
              </span>
              <strong>{tokenFormat(stats.biggest_pot_won)}</strong>
              <small>fichas em uma única mão</small>
            </div>
            <div className="poker-stat-card">
              <span className="poker-stat-label">
                <Coins size={14} /> Fichas acumuladas
              </span>
              <strong>{tokenFormat(stats.total_chips_accumulated)}</strong>
              <small>total de fichas ganhas em potes</small>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-8">
            <section className="poker-panel lg:col-span-1">
              <div className="flex items-center gap-2 mb-4">
                <Sparkles size={16} className="text-gold" />
                <h2 className="text-base font-semibold">Combinações vencedoras</h2>
              </div>
              {stats.top_combinations.length > 0 ? (
                <div className="space-y-3">
                  {stats.top_combinations.map((combo) => (
                    <div key={combo.hand_name}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="font-medium text-foreground">{combo.hand_name}</span>
                        <span className="text-muted-foreground">
                          {combo.wins} {combo.wins === 1 ? "vitória" : "vitórias"}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-secondary overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${Math.round((combo.wins / maxComboWins) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Vença mãos no Showdown para ver suas combinações mais frequentes.
                </p>
              )}
            </section>

            <section className="poker-panel lg:col-span-2">
              <div className="flex items-center gap-2 mb-4">
                <TrendingUp size={16} className="text-primary" />
                <h2 className="text-base font-semibold">Últimas mãos jogadas</h2>
              </div>
              <div className="space-y-3">
                {stats.recent_hands.map((entry) => (
                  <div
                    key={entry.id}
                    className={`poker-history-row ${entry.won ? "is-win" : "is-loss"}`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground truncate">
                          {entry.lobby_name}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          Mão #{entry.hand_number}
                        </span>
                        <span className={`poker-result-pill ${entry.won ? "is-win" : "is-loss"}`}>
                          {entry.won ? "Vitória" : "Derrota"}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {entry.hand_name || "—"} · Pote total: {tokenFormat(entry.pot_total)} fichas
                      </p>
                      {(entry.hole_cards.length > 0 || entry.community_cards.length > 0) && (
                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          {entry.hole_cards.length > 0 && (
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] uppercase text-muted-foreground mr-0.5">
                                Mão:
                              </span>
                              {entry.hole_cards.map((c) => (
                                <MiniCardBadge key={`h-${c}`} id={c} />
                              ))}
                            </div>
                          )}
                          {entry.community_cards.length > 0 && (
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] uppercase text-muted-foreground mr-0.5">
                                Mesa:
                              </span>
                              {entry.community_cards.map((c) => (
                                <MiniCardBadge key={`b-${c}`} id={c} />
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <strong
                        className={`text-sm ${entry.net_chips >= 0 ? "text-primary" : "text-destructive"}`}
                      >
                        {entry.net_chips >= 0 ? "+" : ""}
                        {tokenFormat(entry.net_chips)}
                      </strong>
                      <small className="block text-[10px] text-muted-foreground">
                        {new Date(entry.created_at).toLocaleString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}
    </AppShell>
  );
}
