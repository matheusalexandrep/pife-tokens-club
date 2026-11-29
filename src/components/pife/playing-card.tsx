import { useState, type CSSProperties, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { cardInfo } from "@/lib/pife/types";

export function PlayingCard({
  id,
  selected = false,
  faceDown = false,
  interactive3d = true,
  className = "",
  style,
  onClick,
  onPointerDown,
}: {
  id: number;
  selected?: boolean;
  faceDown?: boolean;
  interactive3d?: boolean;
  className?: string;
  style?: CSSProperties;
  onClick?: () => void;
  onPointerDown?: (e: PointerEvent<HTMLButtonElement>) => void;
}) {
  const c = cardInfo(id);
  const [tilt, setTilt] = useState<{ rx: number; ry: number; gx: number; gy: number } | null>(null);

  function handlePointerMove(e: PointerEvent<HTMLButtonElement>) {
    if (!interactive3d || e.pointerType === "touch") return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = (px - 0.5) * 18;
    const rx = (0.5 - py) * 16;
    setTilt({
      rx,
      ry,
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
    });
  }

  function handlePointerLeave() {
    if (tilt) setTilt(null);
  }

  const cardStyle = {
    ...style,
    ...(tilt
      ? {
          "--card-rx": `${tilt.rx.toFixed(1)}deg`,
          "--card-ry": `${tilt.ry.toFixed(1)}deg`,
          "--glare-x": `${tilt.gx}%`,
          "--glare-y": `${tilt.gy}%`,
        }
      : {}),
  } as CSSProperties;

  return (
    <Button
      variant="card"
      data-card-id={id}
      className={`card-3d ${c.red ? "red" : ""} ${selected ? "selected" : ""} ${faceDown ? "is-facedown" : ""} ${tilt ? "is-tilting" : ""} ${className}`.trim()}
      style={cardStyle}
      aria-label={`${c.label} de ${["paus", "ouros", "copas", "espadas"][c.suit]}`}
      aria-pressed={selected}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      draggable={false}
    >
      <span className="card-3d-inner">
        <span className="card-3d-face card-3d-front">
          <span className="card-3d-frame" aria-hidden="true" />
          <span className="card-corner">
            {c.label}
            <span>{c.symbol}</span>
          </span>
          <span className="card-symbol">{c.symbol}</span>
          <span className="card-corner bottom">
            {c.label}
            <span>{c.symbol}</span>
          </span>
          <span className="card-3d-glare" aria-hidden="true" />
        </span>
        <span className="card-3d-face card-3d-back" aria-hidden="true">
          <span className="card-back-medallion">♠</span>
          <span className="card-3d-glare" />
        </span>
      </span>
    </Button>
  );
}

export function CardBack3D({
  className = "",
  stackDepth = 0,
  disabled = false,
  ariaLabel = "Carta virada",
  onClick,
  onPointerDown,
}: {
  className?: string;
  stackDepth?: number;
  disabled?: boolean;
  ariaLabel?: string;
  onClick?: () => void;
  onPointerDown?: (e: PointerEvent<HTMLButtonElement>) => void;
}) {
  const layers = Math.max(0, Math.min(4, stackDepth));
  return (
    <div className="card-3d-stack" style={{ "--stack-depth": layers } as CSSProperties}>
      {layers >= 3 && <span className="card-stack-layer layer-3" aria-hidden="true" />}
      {layers >= 2 && <span className="card-stack-layer layer-2" aria-hidden="true" />}
      {layers >= 1 && <span className="card-stack-layer layer-1" aria-hidden="true" />}
      <Button
        variant="card"
        className={`card-3d card-back is-facedown ${className}`.trim()}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={onClick}
        onPointerDown={onPointerDown}
        draggable={false}
      >
        <span className="card-3d-inner">
          <span className="card-3d-face card-3d-back card-3d-back-solo">
            <span className="card-back-medallion">♠</span>
            <span className="card-3d-glare" aria-hidden="true" />
          </span>
        </span>
      </Button>
    </div>
  );
}
