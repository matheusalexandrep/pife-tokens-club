import { useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pokerAction } from "@/lib/poker/poker.functions";
import { POKER_CAPACITIES, validatePokerLobbyConfig } from "@/lib/poker/types";
import { tokenFormat } from "@/lib/pife/types";
import { usePlayer } from "@/components/pife/player-context";
import { Coins, Lock, Globe, ArrowRight } from "lucide-react";
import { toast } from "sonner";

export function PokerLobbyDialog({
  mode,
  onClose,
}: {
  mode: "create" | "invite" | null;
  onClose: () => void;
}) {
  const { player } = usePlayer();
  const [isPrivate, setPrivate] = useState(false);
  const [startingChips, setStartingChips] = useState(1000);
  const [smallBlind, setSmallBlind] = useState(10);
  const [bigBlind, setBigBlind] = useState(20);
  const [busy, setBusy] = useState(false);
  const act = useServerFn(pokerAction);
  const navigate = useNavigate();
  const query = useQueryClient();

  const configError =
    mode === "create" ? validatePokerLobbyConfig(startingChips, smallBlind, bigBlind) : null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!player || player.name.trim().length < 2) {
      toast.error("Informe seu nome antes de entrar em uma mesa.");
      return;
    }
    if (mode === "create" && configError) {
      toast.error(configError);
      return;
    }
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const id = await act({
        data:
          mode === "invite"
            ? {
                action: "invite",
                player_id: player.id,
                player_secret: player.secret,
                payload: {
                  code: String(f.get("code")),
                  player_name: player.name,
                },
              }
            : {
                action: "create",
                player_id: player.id,
                player_secret: player.secret,
                payload: {
                  name: String(f.get("name")),
                  capacity: Number(f.get("capacity")),
                  starting_chips: startingChips,
                  small_blind: smallBlind,
                  big_blind: bigBlind,
                  private: isPrivate,
                  player_name: player.name,
                },
              },
      });
      await query.invalidateQueries({ queryKey: ["poker-lobbies"] });
      onClose();
      if (id) await navigate({ to: "/poker/sala/$roomId", params: { roomId: id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível entrar na mesa.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={mode !== null}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {mode === "invite" ? "Entrar em mesa privada" : "Nova mesa de Texas Hold'em"}
          </DialogTitle>
          <DialogDescription>
            {mode === "invite"
              ? "Digite o código de convite compartilhado pelo anfitrião."
              : "Configure fichas virtuais iniciais e blinds. Todos começam com o mesmo saldo."}
          </DialogDescription>
        </DialogHeader>
        <form className="form-stack mt-3" onSubmit={submit}>
          {mode === "invite" ? (
            <label className="field">
              Código do convite
              <Input
                name="code"
                placeholder="Ex.: AB12CD34EF"
                required
                maxLength={10}
                className="uppercase"
              />
            </label>
          ) : (
            <>
              <label className="field">
                Nome da mesa
                <Input
                  name="name"
                  minLength={3}
                  maxLength={50}
                  placeholder="Mesa Texas dos Amigos"
                  required
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  Jogadores (2 a 6)
                  <select aria-label="Jogadores" name="capacity" defaultValue="6">
                    {POKER_CAPACITIES.map((count) => (
                      <option key={count} value={String(count)}>
                        {count} jogadores
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Fichas iniciais
                  <Input
                    name="starting_chips"
                    type="number"
                    min={100}
                    max={1000000}
                    step={50}
                    value={startingChips}
                    onChange={(e) => setStartingChips(Number(e.target.value))}
                    required
                  />
                </label>
                <label className="field">
                  Small Blind
                  <Input
                    name="small_blind"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    value={smallBlind}
                    onChange={(e) => {
                      const nextSb = Number(e.target.value);
                      setSmallBlind(nextSb);
                      if (bigBlind < nextSb * 2) setBigBlind(nextSb * 2);
                    }}
                    required
                  />
                </label>
                <label className="field">
                  Big Blind
                  <Input
                    name="big_blind"
                    type="number"
                    min={2}
                    max={200000}
                    step={1}
                    value={bigBlind}
                    onChange={(e) => setBigBlind(Number(e.target.value))}
                    required
                  />
                </label>
              </div>
              <div className="field">
                Visibilidade da mesa
                <div className="segment">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setPrivate(false)}
                    className={`flex-1 ${!isPrivate ? "selected" : ""}`}
                  >
                    <Globe />
                    Pública
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setPrivate(true)}
                    className={`flex-1 ${isPrivate ? "selected" : ""}`}
                  >
                    <Lock />
                    Privada
                  </Button>
                </div>
              </div>
              {configError ? (
                <p className="text-xs text-destructive">{configError}</p>
              ) : (
                <div className="rounded-lg border border-border/60 bg-secondary/40 p-3 text-xs text-muted-foreground flex items-center gap-2">
                  <Coins size={15} className="text-gold shrink-0" />
                  <span>
                    Cada jogador entra com{" "}
                    <strong className="text-foreground">{tokenFormat(startingChips)} fichas</strong>{" "}
                    virtuais · Blinds{" "}
                    <strong className="text-gold">
                      {tokenFormat(smallBlind)} / {tokenFormat(bigBlind)}
                    </strong>
                    .
                  </span>
                </div>
              )}
            </>
          )}
          <Button type="submit" disabled={busy || Boolean(configError)} className="w-full h-11">
            {busy
              ? "Preparando mesa…"
              : mode === "invite"
                ? "Entrar na mesa"
                : "Criar mesa de Poker"}
            <ArrowRight size={15} />
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
