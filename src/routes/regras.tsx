import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/pife/app-shell";
import { PlayingCard } from "@/components/pife/playing-card";

export const Route = createFileRoute("/regras")({
  head: () => ({
    meta: [
      { title: "Regras do Pife — Pife Club" },
      {
        name: "description",
        content:
          "Aprenda as regras de Pife: trincas, sequências, turnos, tokens por partida e vitórias com 9 ou 10 cartas.",
      },
      { property: "og:title", content: "Regras do Pife — Pife Club" },
      { property: "og:description", content: "Tudo para começar sua próxima rodada de Pife." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Rules,
});

function Rules() {
  return (
    <AppShell title="Como jogar">
      <span className="eyebrow">BOAS CARTAS COMEÇAM AQUI</span>
      <h1 className="page-title">O jogo é Pife. A diversão é de todos.</h1>
      <div className="max-w-3xl mt-9 rules-list">
        <section>
          <h2 className="text-foreground text-lg mb-3">01 · A mesa</h2>
          <p>
            De 2 a 6 jogadores, dois baralhos de 52 cartas e nenhum curinga. Cada jogador recebe 9
            cartas. A primeira vez é sorteada. Não há login: basta colocar seu nome e entrar.
          </p>
        </section>
        <section>
          <h2 className="text-foreground text-lg mb-3">02 · Os jogos</h2>
          <p>
            <strong>Trinca:</strong> três ou quatro cartas do mesmo valor, com naipes diferentes.
          </p>
          <div className="flex gap-2 my-5">
            {[12, 25, 38].map((c) => (
              <PlayingCard key={c} id={c} />
            ))}
          </div>
          <p>
            <strong>Sequência:</strong> três ou mais cartas seguidas, do mesmo naipe. O ás pode
            formar sequência tanto no começo (A-2-3) quanto no fim do baralho (Q-K-A); não vale dar
            a volta (K-A-2).
          </p>
          <div className="flex gap-2 my-5">
            {[3, 4, 5].map((c) => (
              <PlayingCard key={c} id={c} />
            ))}
          </div>
        </section>
        <section>
          <h2 className="text-foreground text-lg mb-3">03 · A sua vez</h2>
          <p>
            Compre uma carta do monte ou pegue a última carta da lixeira. Organize sua mão, descarte
            uma carta e passe a vez. Você tem 30 segundos (com aviso sonoro nos 15 segundos finais,
            ficando mais intenso nos últimos 10s); se o tempo acabar, uma carta da sua mão que não
            combina com o jogo é descartada automaticamente, uma nova é puxada do monte (se ainda
            não tiver comprado) e a vez passa adiante. Uma queda de conexão não remove você da
            partida.
          </p>
        </section>
        <section>
          <h2 className="text-foreground text-lg mb-3">04 · Hora de bater</h2>
          <p>
            <strong>Com 9 cartas:</strong> forme jogos válidos usando 9 cartas (por exemplo, três
            jogos de 3 ou um de 4 e outro de 5) e clique em <strong>Bater</strong>. Se estiver com
            10 cartas, a carta excedente é descartada automaticamente ao bater.
          </p>
          <p>
            <strong>Com 10 cartas:</strong> depois de comprar, complete jogos válidos usando as dez
            cartas. Não é necessário descartar.
          </p>
          <p>
            <strong>Bater na lixeira (furar a fila):</strong> se a carta no topo da lixeira for a
            última carta que falta para fechar o seu jogo, você pode clicar em{" "}
            <strong>Bater com lixeira</strong> mesmo fora da sua vez (antes do jogador da vez
            comprar) — válido exclusivamente para bater.
          </p>
        </section>
        <section>
          <h2 className="text-foreground text-lg mb-3">05 · Tokens da partida</h2>
          <p>
            Os tokens existem <strong>apenas dentro da partida</strong> — não há carteira fixa nem
            saldo acumulado entre salas. Ao criar o lobby, o anfitrião escolhe quantos tokens cada
            jogador começa e quantos tokens serão descontados de cada oponente a cada vitória de
            rodada.
          </p>
          <p>
            Sempre que alguém bate, apenas os oponentes perdem o valor definido. Quem zerar seus
            tokens é eliminado, e as rodadas continuam até restar apenas um jogador campeão na mesa.
          </p>
          <p className="text-primary">
            Os tokens são exclusivamente virtuais, usados apenas para acompanhar a disputa de cada
            partida.
          </p>
        </section>
      </div>
    </AppShell>
  );
}
