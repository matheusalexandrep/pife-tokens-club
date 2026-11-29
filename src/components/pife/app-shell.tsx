import { useState, type ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import {
  LayoutGrid,
  BookOpen,
  ArrowUpRight,
  ShieldCheck,
  UserRound,
  Pencil,
  Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { NameDialog } from "./name-dialog";
import { usePlayer } from "./player-context";
import { usePwaInstall } from "./pwa";
import { playerInitials } from "@/lib/pife/types";

export function AppShell({
  children,
  title = "Salão de jogos",
}: {
  children: ReactNode;
  title?: string;
}) {
  const { player, hasName } = usePlayer();
  const { canInstall, install } = usePwaInstall();
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const path = useLocation({ select: (l) => l.pathname });
  const links = [
    { to: "/" as const, label: "Salão de jogos", icon: LayoutGrid },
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
            <h3 className="text-xs font-semibold mt-3">Sem login. Só jogar.</h3>
            <p>
              Escolha seu nome, crie a mesa e defina os tokens da partida.
              <br />
              100% diversão.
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
            {canInstall && (
              <Button variant="secondary" className="h-10 gap-2" onClick={() => void install()}>
                <Download size={15} />
                <span className="hidden sm:inline">Instalar app</span>
              </Button>
            )}
            {hasName && player ? (
              <Button
                variant="outline"
                className="h-10 gap-2.5 pl-2 pr-3"
                onClick={() => setNameDialogOpen(true)}
                title="Alterar seu nome"
              >
                <span className="avatar !w-7 !h-7 !text-[11px]">{playerInitials(player.name)}</span>
                <span className="max-w-[130px] truncate text-xs font-medium">{player.name}</span>
                <Pencil size={13} className="text-muted-foreground" />
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setNameDialogOpen(true)}>
                <UserRound size={15} />
                Colocar nome
              </Button>
            )}
          </div>
        </header>
        <div className="content">{children}</div>
      </main>
      <NameDialog open={nameDialogOpen} onOpenChange={setNameDialogOpen} />
    </div>
  );
}
