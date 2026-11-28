import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Trophy, Medal } from "lucide-react";
import { AppShell } from "@/components/pife/app-shell";
import { supabase } from "@/integrations/supabase/client";
import type { Ranking } from "@/lib/pife/types";
export const Route = createFileRoute("/ranking")({
  head: () => ({
    meta: [
      { title: "Ranking de jogadores — Pife Club" },
      {
        name: "description",
        content: "Conheça os jogadores com mais vitórias nas mesas de Pife Club.",
      },
      { property: "og:title", content: "Ranking de jogadores — Pife Club" },
      {
        property: "og:description",
        content: "Os grandes jogadores de Pife, classificados por vitórias.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RankingPage,
});
function RankingPage() {
  const { data, error, isPending } = useQuery({
    queryKey: ["ranking"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("pife_ranking");
      if (error) throw error;
      return data as unknown as Ranking[];
    },
  });
  return (
    <AppShell title="Ranking">
      <span className="eyebrow">OS DESTAQUES DO CLUBE</span>
      <h1 className="page-title">Quem manda na mesa?</h1>
      <p className="text-xs text-muted-foreground mb-8">
        Ranking geral · Classificação por vitórias
      </p>
      {error ? (
        <div className="empty-state">Não foi possível carregar o ranking.</div>
      ) : isPending ? (
        <div className="empty-state">Carregando o ranking…</div>
      ) : data?.length ? (
        <table className="data-table">
          <thead>
            <tr>
              <th>Posição</th>
              <th>Jogador</th>
              <th>Vitórias</th>
              <th>Partidas</th>
            </tr>
          </thead>
          <tbody>
            {data.map((p, i) => (
              <tr key={p.name}>
                <td>
                  <span className={i < 3 ? "text-gold" : "text-muted-foreground"}>
                    {i < 3 && <Medal className="inline mr-3" size={18} />}#{i + 1}
                  </span>
                </td>
                <td className="font-semibold">{p.name}</td>
                <td className="text-primary">{p.wins}</td>
                <td>{p.games}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="empty-state">
          <Trophy size={35} />
          <h3 className="text-foreground mb-2">O primeiro lugar pode ser seu.</h3>
          <p>O ranking começa com a primeira partida concluída.</p>
        </div>
      )}
    </AppShell>
  );
}
