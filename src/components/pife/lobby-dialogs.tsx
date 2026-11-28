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
import { Coins, Lock, Globe, ArrowRight } from "lucide-react";
import { toast } from "sonner";
export function LobbyDialog({
  mode,
  onClose,
}: {
  mode: "create" | "invite" | null;
  onClose: () => void;
}) {
  const [isPrivate, setPrivate] = useState(false),
    [busy, setBusy] = useState(false);
  const act = useServerFn(gameAction),
    navigate = useNavigate(),
    query = useQueryClient();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const id = await act({
        data:
          mode === "invite"
            ? { action: "invite", payload: { code: String(f.get("code")) } }
            : {
                action: "create",
                payload: {
                  name: String(f.get("name")),
                  capacity: Number(f.get("capacity")),
                  entry: Number(f.get("entry")),
                  initial_points: Number(f.get("initial_points")),
                  win_cards: Number(f.get("win_cards")),
                  private: isPrivate,
                },
              },
      });
      await query.invalidateQueries({ queryKey: ["account"] });
      onClose();
      if (id) await navigate({ to: "/sala/$roomId", params: { roomId: id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível entrar na sala.");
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
              : "Prepare a mesa e convide os seus amigos."}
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
                    <option value="2">2 jogadores</option>
                    <option value="3">3 jogadores</option>
                    <option value="4">4 jogadores</option>
                  </select>
                </label>
                <label className="field">
                  Entrada em tokens
                  <Input
                    name="entry"
                    type="number"
                    min={0}
                    max={100000}
                    defaultValue={100}
                    required
                  />
                </label>
                <label className="field">
                  Pontos iniciais
                  <Input
                    name="initial_points"
                    type="number"
                    min={1}
                    max={100000}
                    defaultValue={100}
                    required
                  />
                </label>
                <label className="field">
                  Regra de vitória
                  <select aria-label="Regra de vitória" name="win_cards" defaultValue="9">
                    <option value="9">Bater com 9 cartas</option>
                    <option value="10">Bater com 10 cartas</option>
                  </select>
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
              <p className="text-xs text-muted-foreground flex gap-2">
                <Coins size={16} className="text-gold shrink-0" />A entrada é descontada quando a
                partida começa. O vencedor recebe o prêmio total.
              </p>
            </>
          )}
          <Button className="h-11" type="submit" disabled={busy}>
            {busy ? "Preparando…" : mode === "invite" ? "Entrar na sala" : "Criar sala"}
            <ArrowRight />
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
