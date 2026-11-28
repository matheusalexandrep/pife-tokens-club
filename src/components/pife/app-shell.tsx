import { useState, type ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  LayoutGrid,
  Trophy,
  History,
  BookOpen,
  Coins,
  ArrowUpRight,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthDialog } from "./auth-dialog";
import { useAccount } from "./auth-context";
import { myAccount } from "@/lib/pife/game.functions";
import { supabase } from "@/integrations/supabase/client";
import { tokenFormat, playerName } from "@/lib/pife/types";
export function usePlayerData() {
  const { user } = useAccount();
  const get = useServerFn(myAccount);
  return useQuery({
    queryKey: ["account", user?.id],
    queryFn: () => get(),
    enabled: !!user,
    staleTime: 10000,
  });
}
export function AppShell({
  children,
  title = "Salão de jogos",
}: {
  children: ReactNode;
  title?: string;
}) {
  const { user } = useAccount(),
    { data } = usePlayerData();
  const [auth, setAuth] = useState(false);
  const path = useLocation({ select: (l) => l.pathname });
  const links = [
    { to: "/" as const, label: "Salão de jogos", icon: LayoutGrid },
    { to: "/ranking" as const, label: "Ranking", icon: Trophy },
    { to: "/historico" as const, label: "Meu histórico", icon: History },
    { to: "/regras" as const, label: "Como jogar", icon: BookOpen },
  ];
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-symbol">♠</span>
          <span>
            Pife<span className="font-normal"> Club</span>
            <small>BOAS CARTAS. BOA COMPANHIA.</small>
          </span>
        </Link>
        <nav className="sidebar-nav">
          {links.map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} className={`nav-item ${path === to ? "active" : ""}`}>
              <Icon size={18} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <ShieldCheck size={22} className="text-primary" />
            <h3 className="text-xs font-semibold mt-3">A diversão é o que vale.</h3>
            <p>
              Tokens 100% virtuais.
              <br />
              Sem apostas em dinheiro real.
            </p>
            <Link to="/regras" className="flex items-center gap-2 text-xs text-primary mt-3">
              Conheça as regras
              <ArrowUpRight size={14} />
            </Link>
          </div>
          <p className="text-[10px] text-muted-foreground mt-6 px-2">
            © 2026 Pife Club · Feito para jogar.
          </p>
        </div>
      </aside>
      <main className="app-main">
        <header className="topbar">
          <div className="topbar-title">
            <span className="text-muted-foreground text-xs">Pife Club</span>
            <span className="text-muted-foreground mx-3">/</span>
            <span className="text-xs">{title}</span>
          </div>
          <Link to="/" className="brand mobile-brand">
            <span className="brand-symbol">♠</span>Pife Club
          </Link>
          <div className="flex items-center gap-3">
            <span className="connection">
              <span className="status-dot" />
              Clube online
            </span>
            <div className="wallet-chip">
              <Coins size={16} />
              <strong>{data ? tokenFormat(data.balance) : "—"}</strong>
              <span className="text-muted-foreground">tokens</span>
            </div>
            {user ? (
              <>
                <span className="avatar hidden sm:flex" title={playerName(user.id)}>
                  {user.id.slice(0, 2).toUpperCase()}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  title="Sair da conta"
                  aria-label="Sair da conta"
                  onClick={() => supabase.auth.signOut()}
                >
                  <LogOut />
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setAuth(true)}>
                Entrar
                <ArrowUpRight />
              </Button>
            )}
          </div>
        </header>
        <div className="content">{children}</div>
      </main>
      <AuthDialog open={auth} onOpenChange={setAuth} />
    </div>
  );
}
