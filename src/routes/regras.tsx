import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/pife/app-shell";
import { PlayingCard } from "@/components/pife/playing-card";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/regras")({
  head: () => ({
    meta: [
      { title: "Regras — Pife & Poker" },
      {
        name: "description",
        content:
          "Aprenda as regras de Pife e de Poker: combinações, blinds, side pots, showdown e ranking completo das mãos.",
      },
    ],
  }),
  component: Rules,
});

const POKER_RANKING_LIST = [
  { pos: "1º", name: "Royal Flush", desc: "A, K, Q, J e 10 do mesmo naipe." },
  { pos: "2º", name: "Straight Flush", desc: "Cinco cartas consecutivas do mesmo naipe." },
  { pos: "3º", name: "Quadra", desc: "Quatro cartas do mesmo valor + 1 kicker." },
  { pos: "4º", name: "Full House", desc: "Uma trinca combinada com um par." },
  { pos: "5º", name: "Flush", desc: "Cinco cartas do mesmo naipe, em qualquer ordem." },
  {
    pos: "6º",
    name: "Sequência (Straight)",
    desc: "Cinco cartas em ordem numérica de naipes variados (o Ás pode valer baixo em A-2-3-4-5).",
  },
  { pos: "7º", name: "Trinca", desc: "Três cartas do mesmo valor + 2 kickers." },
  { pos: "8º", name: "Dois Pares", desc: "Dois pares diferentes + 1 kicker." },
  { pos: "9º", name: "Um Par", desc: "Duas cartas do mesmo valor + 3 kickers." },
  {
    pos: "10º",
    name: "Carta Alta",
    desc: "Quando nenhuma combinação se forma, vale a maior carta.",
  },
];

function Rules() {
  const [gameTab, setGameTab] = useState<"pife" | "poker">("pife");

  return (
    <AppShell title="Como jogar">
      <span className="eyebrow">BOAS CARTAS COMEÇAM AQUI</span>
      <h1 className="page-title">Regras do Clube: Pife e Poker.</h1>

      <div className="segment max-w-sm mt-6">
        <Button
          variant="ghost"
          onClick={() => setGameTab("pife")}
          className={`flex-1 ${gameTab === "pife" ? "selected" : ""}`}
        >
          Pife (Pif Paf)
        </Button>
        <Button
          variant="ghost"
          onClick={() => setGameTab("poker")}
          className={`flex-1 ${gameTab === "poker" ? "selected" : ""}`}
        >
          Poker
        </Button>
      </div>

      {gameTab === "pife" ? (
        <div className="max-w-3xl mt-8 rules-list">
          <section>
            <h2 className="text-foreground text-lg mb-3">01 · A mesa</h2>
            <p>
              De 2 a 6 jogadores, dois baralhos de 52 cartas e nenhum curinga. Antes da primeira
              partida do lobby, todos participam do <strong>Sorteio inicial</strong> retirando a
              primeira carta do monte para definir quem começa (Rei é a maior carta e Ás vale 1,
              sendo a menor; naipes não desempatam). Depois, todas as 104 cartas voltam ao baralho,
              são embaralhadas e cada jogador recebe 9 cartas. Não há login: basta colocar seu nome
              e entrar.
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
              formar sequência tanto no começo (A-2-3) quanto no fim do baralho (Q-K-A); não vale
              dar a volta (K-A-2).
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
              Compre uma carta do monte ou pegue a última carta da lixeira. Na primeira jogada da
              rodada (com a lixeira vazia), o primeiro jogador tem direito a puxar até 2 cartas do
              monte — desde que devolva para a lixeira a mesma carta que acabou de puxar; se
              descartar outra carta da mão, a vez passa normalmente. Organize sua mão, descarte uma
              carta e passe a vez. Você tem 20 segundos (com aviso sonoro nos 12 segundos finais,
              ficando mais intenso nos últimos 10s); se o tempo acabar, uma carta da sua mão que não
              combina com o jogo é descartada automaticamente, uma nova é puxada do monte (se ainda
              não tiver comprado) e a vez passa adiante.
            </p>
          </section>
          <section>
            <h2 className="text-foreground text-lg mb-3">04 · Hora de bater</h2>
            <p>
              <strong>Com 9 cartas:</strong> forme jogos válidos usando 9 cartas e clique em{" "}
              <strong>Bater</strong>. Se estiver com 10 cartas, a carta excedente é descartada
              automaticamente ao bater.
            </p>
            <p>
              <strong>Com 10 cartas:</strong> depois de comprar, complete jogos válidos usando as
              dez cartas. Não é necessário descartar.
            </p>
            <p>
              <strong>Bater na lixeira (furar a fila):</strong> se a carta no topo da lixeira fechar
              seu jogo, clique em <strong>Bater com lixeira</strong> mesmo fora da sua vez antes do
              jogador da vez comprar.
            </p>
          </section>
          <section>
            <h2 className="text-foreground text-lg mb-3">05 · Tokens da partida</h2>
            <p>
              Os tokens existem <strong>apenas dentro da partida</strong> — não há carteira fixa nem
              dinheiro real. Sempre que alguém bate, cada oponente perde o valor definido e quem
              bateu recebe todos os tokens perdidos pelos oponentes. Quem chegar a 0 tokens é
              desclassificado da partida, até restar um campeão.
            </p>
          </section>
        </div>
      ) : (
        <div className="max-w-3xl mt-8 rules-list">
          <section>
            <h2 className="text-foreground text-lg mb-3">01 · Baralho, Dealer e Blinds</h2>
            <p>
              Baralho tradicional de <strong>52 cartas sem curingas</strong>, para 2 a 6 jogadores.
              Cada participante começa com a mesma quantidade de fichas virtuais. A cada mão, o
              botão de <strong>Dealer (D)</strong> gira no sentido horário; o jogador à esquerda
              paga o <strong>Small Blind (SB)</strong> e o seguinte paga o{" "}
              <strong>Big Blind (BB)</strong>. Em mesas de 2 jogadores (<em>Heads-up</em>), o Dealer
              paga o Small Blind e o adversário paga o Big Blind.
            </p>
          </section>
          <section>
            <h2 className="text-foreground text-lg mb-3">02 · As 4 rodadas (Streets)</h2>
            <p>
              <strong>Pré-flop:</strong> cada jogador recebe 2 cartas fechadas exclusivas e ocorrem
              as primeiras apostas.
            </p>
            <p>
              <strong>Flop:</strong> 3 cartas comunitárias são reveladas no centro da mesa.
            </p>
            <p>
              <strong>Turn:</strong> a 4ª carta comunitária é revelada.
            </p>
            <p>
              <strong>River:</strong> a 5ª e última carta comunitária é revelada, seguida da rodada
              final de apostas e do <strong>Showdown</strong>.
            </p>
          </section>
          <section>
            <h2 className="text-foreground text-lg mb-3">03 · Ações e Potes Secundários</h2>
            <p>
              Na sua vez você pode usar <strong>Fold</strong> (desistir), <strong>Check</strong>{" "}
              (passar quando não há aposta pendente), <strong>Call</strong> (igualar a aposta),{" "}
              <strong>Bet / Raise</strong> (apostar ou aumentar respeitando o mínimo) ou{" "}
              <strong>All-in</strong> (colocar todas as fichas restantes). Quando há jogadores em
              All-in com saldos diferentes, o servidor cria automaticamente{" "}
              <strong>potes secundários (Side Pots)</strong> para que cada jogador dispute apenas os
              potes para os quais contribuiu.
            </p>
          </section>
          <section>
            <h2 className="text-foreground text-lg mb-3">04 · Ranking oficial das mãos</h2>
            <div className="flex gap-2 my-5">
              {[39, 51, 50, 49, 48].map((c) => (
                <PlayingCard key={c} id={c} />
              ))}
            </div>
            <div className="space-y-2 mt-4">
              {POKER_RANKING_LIST.map((item) => (
                <div
                  key={item.name}
                  className="flex items-start gap-3 rounded-lg border border-border/60 bg-card/60 px-3.5 py-2.5"
                >
                  <span className="text-xs font-bold text-gold w-7 shrink-0 pt-0.5">
                    {item.pos}
                  </span>
                  <div>
                    <strong className="text-sm text-foreground">{item.name}</strong>
                    <p className="text-xs text-muted-foreground !m-0">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-primary mt-4">
              Em caso de empate exato (inclusive nos kickers; naipes nunca desempatam), o pote é
              dividido igualmente, com eventual ficha indivisível entregue a partir do primeiro
              vencedor à esquerda do Dealer.
            </p>
          </section>
        </div>
      )}
    </AppShell>
  );
}
