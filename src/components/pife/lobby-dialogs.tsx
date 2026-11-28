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
import { gameAction } from "@/lib/pife/game.functions";
import { LOBBY_CAPACITIES, tokenFormat, validateMatchTokenConfig } from "@/lib/pife/types";
import { usePlayer } from "./player-context";
import { Coins, Lock, Globe, ArrowRight } from "lucide-react";
import { toast } from "sonner";

export function LobbyDialog({
  mode,
  onClose,
}: {
  mode: "create" | "invite" | null;
  onClose: () => void;
}) {
  const { player } = usePlayer();
  const [isPrivate, setPrivate] = useState(false);
  const [matchTokens, setMatchTokens] = useState(10);
  const [lossPenalty, setLossPenalty] = useState(1);
  const [busy, setBusy] = useState(false);
  const act = useServerFn(gameAction);
  const navigate = useNavigate();
  const query = useQueryClient();

  const tokenError = mode === "create" ? validateMatchTokenConfig(matchTokens, lossPenalty) : null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!player || player.name.trim().length < 2) {
      toast.error("Informe seu nome antes de entrar em uma sala.");
      return;
    }
    if (mode === "create" && tokenError) {
      toast.error(tokenError);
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
                  match_tokens: matchTokens,
                  loss_penalty: lossPenalty,
                  win_cards: Number(f.get("win_cards")),
                  private: isPrivate,
                  player_name: player.name,
                },
              },
      });
      await query.invalidateQueries({ queryKey: ["lobbies"] });
      onClose();
      if (id) await navigate({ to: "/sala/$roomId", params: { roomId: id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível entrar na sala.");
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
            {mode === "invite" ? "Entre com um convite" : "Sua mesa, suas regras."}
          </DialogTitle>
          <DialogDescription>
            {mode === "invite"
              ? "Encontre seus amigos usando o código da sala."
              : "Defina os tokens da partida e quanto é descontado a cada vitória do oponente."}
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
                Nome da sala
                <Input
                  name="name"
                  minLength={3}
                  maxLength={50}
                  placeholder="A mesa dos amigos"
                  required
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  Jogadores
                  <select aria-label="Jogadores" name="capacity" defaultValue="4">
                    {LOBBY_CAPACITIES.map((count) => (
                      <option key={count} value={String(count)}>
                        {count} jogadores
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Regra de vitória
                  <select aria-label="Regra de vitória" name="win_cards" defaultValue="9">
                    <option value="9">Bater com 9 cartas</option>
                    <option value="10">Bater com 10 cartas</option>
                  </select>
                </label>
                <label className="field">
                  Tokens na partida
                  <Input
                    name="match_tokens"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    value={matchTokens}
                    onChange={(e) => setMatchTokens(Number(e.target.value))}
                    required
                  />
                </label>
                <label className="field">
                  Desconto por vitória
                  <Input
                    name="loss_penalty"
                    type="number"
                    min={1}
                    max={Math.max(1, matchTokens)}
                    step={1}
                    value={lossPenalty}
                    onChange={(e) => setLossPenalty(Number(e.target.value))}
                    required
                  />
                </label>
              </div>
              <div className="field">
                Visibilidade da sala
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
              {tokenError ? (
                <p className="text-xs text-destructive">{tokenError}</p>
              ) : (
                <p className="text-xs text-muted-foreground flex gap-2">
                  <Coins size={16} className="text-gold shrink-0 mt-0.5" />
                  <span>
                    Cada jogador começa com{" "}
                    <strong className="text-foreground">{tokenFormat(matchTokens)}</strong> tokens
                    nesta partida. Quando alguém bate, os oponentes perdem{" "}
                    <strong className="text-foreground">{tokenFormat(lossPenalty)}</strong>{" "}
                    {lossPenalty === 1 ? "token" : "tokens"}. Quem zerar é eliminado.
                  </span>
                </p>
              )}
            </>
          )}
          <Button className="h-11" type="submit" disabled={busy || Boolean(tokenError)}>
            {busy ? "Preparando…" : mode === "invite" ? "Entrar na sala" : "Criar sala"}
            <ArrowRight />
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
