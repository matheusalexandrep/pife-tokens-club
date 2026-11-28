import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { History, Coins, Trophy } from "lucide-react";
import { AppShell, usePlayerData } from "@/components/pife/app-shell";
import { useAccount } from "@/components/pife/auth-context";
import { AuthDialog } from "@/components/pife/auth-dialog";
import { Button } from "@/components/ui/button";
import { tokenFormat } from "@/lib/pife/types";
export const Route = createFileRoute("/historico")({
  head: () => ({
    meta: [
      { title: "Meu histórico — Pife Club" },
      {
        name: "description",
        content: "Consulte suas partidas e todas as movimentações de tokens virtuais.",
      },
      { property: "og:title", content: "Meu histórico — Pife Club" },
      { property: "og:description", content: "Resultados e extrato de tokens do Pife Club." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HistoryPage,
});
function HistoryPage() {
  const { user } = useAccount(),
    { data, error, isPending } = usePlayerData();
  const [auth, setAuth] = useState(false),
    [tab, setTab] = useState("matches");
  return (
    <AppShell title="Meu histórico">
      <span className="eyebrow">CADA RODADA CONTA</span>
      <h1 className="page-title">Meu histórico</h1>
      <p className="text-muted-foreground text-xs mb-8">
        Suas partidas e seus tokens, em um só lugar.
      </p>
      {!user ? (
        <div className="empty-state">
          <History />
          <p className="mb-5">Entre para consultar seu histórico.</p>
          <Button onClick={() => setAuth(true)}>Entrar na minha conta</Button>
        </div>
      ) : error ? (
        <div className="empty-state">{error.message}</div>
      ) : isPending ? (
        <div className="empty-state">Carregando suas partidas…</div>
      ) : (
        data && (
          <>
            <div className="flex items-center justify-between gap-5 mb-7">
              <div className="segment">
                <Button
                  variant="ghost"
                  className={tab === "matches" ? "selected" : ""}
                  onClick={() => setTab("matches")}
                >
                  <Trophy />
                  Partidas
                </Button>
                <Button
                  variant="ghost"
                  className={tab === "tokens" ? "selected" : ""}
                  onClick={() => setTab("tokens")}
                >
                  <Coins />
                  Extrato
                </Button>
              </div>
              <span className="text-gold font-semibold">{tokenFormat(data.balance)} tokens</span>
            </div>
            {tab === "matches" ? (
              data.history.length ? (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Sala</th>
                      <th>Resultado</th>
                      <th>Tokens</th>
                      <th>Data</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.history.map((r) => (
                      <tr key={r.id}>
                        <td>{r.lobbies?.name ?? "Mesa de Pife"}</td>
                        <td className={r.winner ? "text-primary" : "text-muted-foreground"}>
                          {r.winner ? "Vitória" : "Derrota"}
                        </td>
                        <td className={r.net_tokens >= 0 ? "text-gold" : "text-muted-foreground"}>
                          {r.net_tokens > 0 ? "+" : ""}
                          {tokenFormat(r.net_tokens)}
                        </td>
                        <td>{new Date(r.created_at).toLocaleDateString("pt-BR")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="empty-state">
                  <Trophy />
                  <h3 className="text-foreground mb-2">Sua primeira rodada está por vir.</h3>
                  <p>As partidas concluídas aparecem aqui.</p>
                </div>
              )
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Movimentação</th>
                    <th>Tokens</th>
                    <th>Data</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ledger.map((t) => (
                    <tr key={t.id}>
                      <td>
                        {(
                          {
                            welcome: "Boas-vindas",
                            entry: "Entrada na partida",
                            prize: "Prêmio da partida",
                          } as Record<string, string>
                        )[t.kind] ?? t.kind}
                      </td>
                      <td className={t.amount >= 0 ? "text-primary" : "text-muted-foreground"}>
                        {t.amount > 0 ? "+" : ""}
                        {tokenFormat(t.amount)}
                      </td>
                      <td>{new Date(t.created_at).toLocaleDateString("pt-BR")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )
      )}
      <AuthDialog open={auth} onOpenChange={setAuth} />
    </AppShell>
  );
}
