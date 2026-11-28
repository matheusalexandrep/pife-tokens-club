import { Button } from "@/components/ui/button";
import { cardInfo } from "@/lib/pife/types";
export function PlayingCard({
  id,
  selected = false,
  onClick,
  draggable = false,
  onDragStart,
  onDrop,
}: {
  id: number;
  selected?: boolean;
  onClick?: () => void;
  draggable?: boolean;
  onDragStart?: () => void;
  onDrop?: () => void;
}) {
  const c = cardInfo(id);
  return (
    <Button
      variant="card"
      className={`${c.red ? "red" : ""} ${selected ? "selected" : ""}`}
      aria-label={`${c.label} de ${["paus", "ouros", "copas", "espadas"][c.suit]}`}
      aria-pressed={selected}
      onClick={onClick}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDrop?.();
      }}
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
