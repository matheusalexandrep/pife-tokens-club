import type { PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { cardInfo } from "@/lib/pife/types";

export function PlayingCard({
  id,
  selected = false,
  className = "",
  onClick,
  onPointerDown,
}: {
  id: number;
  selected?: boolean;
  className?: string;
  onClick?: () => void;
  onPointerDown?: (e: PointerEvent<HTMLButtonElement>) => void;
}) {
  const c = cardInfo(id);
  return (
    <Button
      variant="card"
      data-card-id={id}
      className={`${c.red ? "red" : ""} ${selected ? "selected" : ""} ${className}`.trim()}
      aria-label={`${c.label} de ${["paus", "ouros", "copas", "espadas"][c.suit]}`}
      aria-pressed={selected}
      onClick={onClick}
      onPointerDown={onPointerDown}
      draggable={false}
    >
      <span className="card-corner">
        {c.label}
        <span>{c.symbol}</span>
      </span>
      <span className="card-symbol">{c.symbol}</span>
      <span className="card-corner bottom">
        {c.label}
        <span>{c.symbol}</span>
      </span>
    </Button>
  );
}
