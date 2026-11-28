import { useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { LovableMark } from "@lovable.dev/cloud-auth-js/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { toast } from "sonner";
function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}
export function AuthDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login"),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email")),
      password = String(f.get("password"));
    setBusy(true);
    try {
      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        setSent(true);
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        if (!data.session) setSent(true);
        else onOpenChange(false);
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        onOpenChange(false);
        toast.success("Bem-vindo à mesa!");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível entrar.");
    } finally {
      setBusy(false);
    }
  }
  async function social(provider: "google" | "lovable") {
    setBusy(true);
    try {
      const result = await lovable.auth.signInWithOAuth(provider, {
        redirect_uri: window.location.origin,
      });
      if (result.error) throw result.error;
      if (!result.redirected) onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[420px]">
        <DialogHeader>
          <div className="brand mb-5">
            <span className="brand-symbol">♠</span>Pife Club
          </div>
          <DialogTitle>
            {sent
              ? "Confira seu email"
              : mode === "signup"
                ? "Um lugar na mesa é seu."
                : mode === "forgot"
                  ? "Recuperar senha"
                  : "Bom ter você por aqui."}
          </DialogTitle>
          <DialogDescription>
            {sent
              ? "Enviamos um link para o seu email. Confira também a caixa de spam."
              : mode === "signup"
                ? "Crie sua conta e receba 1.000 tokens virtuais."
                : mode === "forgot"
                  ? "Receba um link para criar uma nova senha."
                  : "Entre na sua conta para começar a jogar."}
          </DialogDescription>
        </DialogHeader>
        {!sent && (
          <>
            <form onSubmit={submit} className="form-stack mt-3">
              <label className="field">
                Email
                <Input
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="voce@email.com"
                  required
                />
              </label>
              {mode !== "forgot" && (
                <label className="field">
                  Senha
                  <Input
                    name="password"
                    type="password"
                    minLength={8}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    placeholder="Pelo menos 8 caracteres"
                    required
                  />
                </label>
              )}
              {mode === "login" && (
                <Button
                  variant="link"
                  type="button"
                  className="self-end p-0 h-auto text-xs"
                  onClick={() => setMode("forgot")}
                >
                  Esqueci minha senha
                </Button>
              )}
              <Button disabled={busy} type="submit" className="h-11">
                {busy
                  ? "Aguarde…"
                  : mode === "signup"
                    ? "Criar conta"
                    : mode === "forgot"
                      ? "Enviar link"
                      : "Entrar na minha conta"}
              </Button>
            </form>
            {mode !== "forgot" && (
              <>
                <div className="form-divider my-2">ou continue com</div>
                <Button
                  variant="google"
                  className="w-full h-11"
                  disabled={busy}
                  onClick={() => social("google")}
                >
                  <GoogleMark />
                  Continuar com Google
                </Button>
                <Button
                  variant="outline"
                  className="w-full h-11"
                  disabled={busy}
                  onClick={() => social("lovable")}
                >
                  <LovableMark />
                  Continuar com Lovable
                </Button>
              </>
            )}
            <Button
              variant="link"
              onClick={() => {
                setMode(mode === "login" ? "signup" : "login");
                setSent(false);
              }}
              className="text-xs"
            >
              {mode === "login" ? "Ainda não tem conta? Cadastre-se" : "Já tem conta? Entre"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
