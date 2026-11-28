import { useEffect, useState, type FormEvent } from "react";
import { UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePlayer } from "./player-context";
import { toast } from "sonner";

export function NameDialog({
  open,
  onOpenChange,
  onSaved,
  submitLabel = "Salvar nome",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (name: string) => void;
  submitLabel?: string;
}) {
  const { player, setName } = usePlayer();
  const [value, setValue] = useState("");

  useEffect(() => {
    if (open) {
      setValue(player?.name ?? "");
    }
  }, [open, player?.name]);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const clean = value.trim();
    if (clean.length < 2) {
      toast.error("Digite um nome com pelo menos 2 caracteres.");
      return;
    }
    setName(clean);
    onOpenChange(false);
    toast.success(`Bem-vindo à mesa, ${clean}!`);
    onSaved?.(clean);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[400px]">
        <DialogHeader>
          <div className="brand mb-4">
            <span className="brand-symbol">♠</span>Pife Club
          </div>
          <DialogTitle>Como quer ser chamado?</DialogTitle>
          <DialogDescription>
            Não precisa de conta nem senha. Basta informar o nome que aparecerá na mesa.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="form-stack mt-3">
          <label className="field">
            Seu nome
            <Input
              name="player_name"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              minLength={2}
              maxLength={24}
              placeholder="Ex.: Matheus"
              autoComplete="nickname"
              autoFocus
              required
            />
          </label>
          <Button type="submit" className="h-11">
            <UserRound />
            {submitLabel}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
