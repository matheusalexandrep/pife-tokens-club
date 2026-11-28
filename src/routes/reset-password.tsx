import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/pife/app-shell";
import { useAccount } from "@/components/pife/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Nova senha — Pife Club" },
      { name: "description", content: "Defina uma nova senha para sua conta no Pife Club." },
      { property: "og:title", content: "Nova senha — Pife Club" },
      { property: "og:description", content: "Recupere o acesso à sua conta de Pife." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Reset,
});
function Reset() {
  const { recovery } = useAccount();
  const [valid, setValid] = useState(false),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    setValid(hash.get("type") === "recovery" || recovery);
  }, [recovery]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      password = String(f.get("password"));
    if (password !== f.get("confirm")) {
      toast.error("As senhas devem ser iguais.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setDone(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível atualizar a senha.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <AppShell title="Nova senha">
      <div className="max-w-md mx-auto py-12">
        <span className="eyebrow">DE VOLTA À MESA</span>
        <h1 className="page-title">{done ? "Senha atualizada." : "Crie sua nova senha."}</h1>
        {done ? (
          <Link to="/" className="text-primary">
            Voltar ao salão
          </Link>
        ) : valid ? (
          <form onSubmit={submit} className="form-stack mt-7">
            <label className="field">
              Nova senha
              <Input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>
            <label className="field">
              Confirme a nova senha
              <Input
                name="confirm"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>
            <Button disabled={busy} type="submit">
              {busy ? "Salvando…" : "Salvar nova senha"}
            </Button>
          </form>
        ) : (
          <p className="text-muted-foreground">
            Abra o link de recuperação enviado ao seu email para definir uma nova senha.
          </p>
        )}
      </div>
    </AppShell>
  );
}
