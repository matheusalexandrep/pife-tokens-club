import { useState, type CSSProperties, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { cardInfo } from "@/lib/pife/types";

type PipCoord = readonly [x: number, y: number, flip?: boolean];

const PIP_LAYOUTS: Record<number, readonly PipCoord[]> = {
  2: [
    [50, 17],
    [50, 83, true],
  ],
  3: [
    [50, 16],
    [50, 50],
    [50, 84, true],
  ],
  4: [
    [27, 17],
    [73, 17],
    [27, 83, true],
    [73, 83, true],
  ],
  5: [
    [27, 17],
    [73, 17],
    [50, 50],
    [27, 83, true],
    [73, 83, true],
  ],
  6: [
    [27, 16],
    [73, 16],
    [27, 50],
    [73, 50],
    [27, 84, true],
    [73, 84, true],
  ],
  7: [
    [27, 16],
    [73, 16],
    [50, 33],
    [27, 50],
    [73, 50],
    [27, 84, true],
    [73, 84, true],
  ],
  8: [
    [27, 15],
    [73, 15],
    [50, 32],
    [27, 50],
    [73, 50],
    [50, 68, true],
    [27, 85, true],
    [73, 85, true],
  ],
  9: [
    [27, 14],
    [73, 14],
    [27, 38],
    [73, 38],
    [50, 50],
    [27, 62, true],
    [73, 62, true],
    [27, 86, true],
    [73, 86, true],
  ],
  10: [
    [27, 13],
    [73, 13],
    [50, 26],
    [27, 38],
    [73, 38],
    [27, 62, true],
    [73, 62, true],
    [50, 74, true],
    [27, 87, true],
    [73, 87, true],
  ],
};

export function SuitGlyph({ suit, className = "" }: { suit: number; className?: string }) {
  // 0 = Paus (♣), 1 = Ouros (♦), 2 = Copas (♥), 3 = Espadas (♠)
  return (
    <svg
      viewBox="0 0 24 24"
      className={`suit-glyph suit-${suit} ${className}`.trim()}
      aria-hidden="true"
      focusable="false"
    >
      {suit === 0 ? (
        /* Paus (♣): 3 distinct separated circular clover lobes + crisp flared stem */
        <g fill="currentColor">
          <circle cx="12" cy="5.8" r="4.05" />
          <circle cx="5.5" cy="13.2" r="4.05" />
          <circle cx="18.5" cy="13.2" r="4.05" />
          <circle cx="12" cy="11.6" r="2.2" />
          <path d="M10.8 13.6 L8.1 22.2 H15.9 L13.2 13.6 Z" />
        </g>
      ) : suit === 1 ? (
        /* Ouros (♦): crisp curved diamond */
        <path
          fill="currentColor"
          d="M12 1.6 Q15.6 8.2 21.4 12 Q15.6 15.8 12 22.4 Q8.4 15.8 2.6 12 Q8.4 8.2 12 1.6 Z"
        />
      ) : suit === 2 ? (
        /* Copas (♥): classic heart with deep top cleft */
        <path
          fill="currentColor"
          d="M12 22 C12 22 2.4 15.4 2.4 8.7 C2.4 5.0 5.3 2.4 8.5 2.4 C10.4 2.4 11.5 3.5 12 4.8 C12.5 3.5 13.6 2.4 15.5 2.4 C18.7 2.4 21.6 5.0 21.6 8.7 C21.6 15.4 12 22 12 22 Z"
        />
      ) : (
        /* Espadas (♠): sharp, unmistakable pointed spearhead + crisp pedestal */
        <path
          fill="currentColor"
          d="M12 1.0 C10.1 4.4 2.8 9.6 2.8 14.5 C2.8 17.6 5.5 19.3 8.4 18.6 C9.8 18.2 10.7 17.2 11.2 16.0 L8.4 22.4 H15.6 L12.8 16.0 C13.3 17.2 14.2 18.2 15.6 18.6 C18.5 19.3 21.2 17.6 21.2 14.5 C21.2 9.6 13.9 4.4 12 1.0 Z"
        />
      )}
    </svg>
  );
}

function CourtEmblem({ rank, red, suit }: { rank: number; red: boolean; suit: number }) {
  const accent = red ? "#b91c2b" : "#1b365d";
  const secondary = red ? "#1b365d" : "#b91c2b";
  return (
    <span className="card-court-box" aria-hidden="true">
      <svg viewBox="0 0 60 88" className="card-court-svg" fill="none">
        {/* Subtle royal diagonal sash */}
        <path d="M6 16 L54 72" stroke="#c89b3c" strokeOpacity="0.28" strokeWidth="1.2" />
        <path d="M54 16 L6 72" stroke="#c89b3c" strokeOpacity="0.28" strokeWidth="1.2" />
        {/* Top royal crest */}
        {rank === 13 ? (
          <g>
            <path
              d="M16 34 L20 20 L30 28 L40 20 L44 34 Z"
              fill="#c89b3c"
              stroke={accent}
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <rect x="16" y="34" width="28" height="4.5" rx="1.2" fill={accent} />
            <circle cx="20" cy="18.5" r="2" fill={secondary} />
            <circle cx="30" cy="15.5" r="2.4" fill="#c89b3c" />
            <circle cx="40" cy="18.5" r="2" fill={secondary} />
          </g>
        ) : rank === 12 ? (
          <g>
            <path
              d="M17 34 Q30 15 43 34 Z"
              fill={accent}
              fillOpacity="0.14"
              stroke="#c89b3c"
              strokeWidth="1.4"
            />
            <path
              d="M19 34 L23 23 L30 30 L37 23 L41 34 Z"
              fill="#c89b3c"
              stroke={accent}
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <circle cx="30" cy="20" r="2.3" fill={accent} />
            <rect x="18" y="34" width="24" height="3.8" rx="1.2" fill={accent} />
          </g>
        ) : (
          <g>
            <path
              d="M20 21 H40 V31 C40 37 30 41 30 41 C30 41 20 37 20 31 Z"
              fill={accent}
              fillOpacity="0.16"
              stroke={accent}
              strokeWidth="1.4"
            />
            <path d="M30 21 V40 M21 29 H39" stroke="#c89b3c" strokeWidth="1.3" />
            <circle cx="30" cy="29" r="2.6" fill="#c89b3c" />
          </g>
        )}

        {/* Center diamond divider */}
        <path d="M30 40 L37 44 L30 48 L23 44 Z" fill="#c89b3c" stroke={accent} strokeWidth="0.9" />

        {/* Mirrored bottom royal crest */}
        <g transform="rotate(180 30 44)">
          {rank === 13 ? (
            <g>
              <path
                d="M16 34 L20 20 L30 28 L40 20 L44 34 Z"
                fill="#c89b3c"
                stroke={accent}
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <rect x="16" y="34" width="28" height="4.5" rx="1.2" fill={accent} />
              <circle cx="20" cy="18.5" r="2" fill={secondary} />
              <circle cx="30" cy="15.5" r="2.4" fill="#c89b3c" />
              <circle cx="40" cy="18.5" r="2" fill={secondary} />
            </g>
          ) : rank === 12 ? (
            <g>
              <path
                d="M17 34 Q30 15 43 34 Z"
                fill={accent}
                fillOpacity="0.14"
                stroke="#c89b3c"
                strokeWidth="1.4"
              />
              <path
                d="M19 34 L23 23 L30 30 L37 23 L41 34 Z"
                fill="#c89b3c"
                stroke={accent}
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <circle cx="30" cy="20" r="2.3" fill={accent} />
              <rect x="18" y="34" width="24" height="3.8" rx="1.2" fill={accent} />
            </g>
          ) : (
            <g>
              <path
                d="M20 21 H40 V31 C40 37 30 41 30 41 C30 41 20 37 20 31 Z"
                fill={accent}
                fillOpacity="0.16"
                stroke={accent}
                strokeWidth="1.4"
              />
              <path d="M30 21 V40 M21 29 H39" stroke="#c89b3c" strokeWidth="1.3" />
              <circle cx="30" cy="29" r="2.6" fill="#c89b3c" />
            </g>
          )}
        </g>
      </svg>
      <span className="card-court-pip top">
        <SuitGlyph suit={suit} />
      </span>
      <span className="card-court-pip bottom">
        <SuitGlyph suit={suit} />
      </span>
    </span>
  );
}

function CardBackArt() {
  return (
    <span className="card-back-ornament" aria-hidden="true">
      <span className="card-back-corner tl" />
      <span className="card-back-corner tr" />
      <span className="card-back-corner bl" />
      <span className="card-back-corner br" />
      <span className="card-back-medallion">
        <span className="card-back-medallion-inner">
          <SuitGlyph suit={3} />
        </span>
      </span>
    </span>
  );
}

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
  const isAce = c.value === 1;
  const isAceOfSpades = isAce && c.suit === 3;
  const isCourt = c.value >= 11;
  const pips = PIP_LAYOUTS[c.value];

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
      className={`card-3d card-copag ${c.red ? "red" : ""} ${selected ? "selected" : ""} ${faceDown ? "is-facedown" : ""} ${tilt ? "is-tilting" : ""} ${className}`.trim()}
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
          <span className={`card-corner ${c.label === "10" ? "is-ten" : ""}`}>
            <span className="card-rank">{c.label}</span>
            <span className="card-corner-suit">
              <SuitGlyph suit={c.suit} />
            </span>
          </span>

          {isAce ? (
            <span className={`card-ace-center ${isAceOfSpades ? "is-spades" : ""}`}>
              {isAceOfSpades && <span className="card-ace-ring" aria-hidden="true" />}
              <span className="card-symbol">
                <SuitGlyph suit={c.suit} />
              </span>
              {isAceOfSpades && (
                <span className="card-ace-mark" aria-hidden="true">
                  PIFE CLUB
                </span>
              )}
            </span>
          ) : isCourt ? (
            <CourtEmblem rank={c.value} red={c.red} suit={c.suit} />
          ) : (
            <span className={`card-pip-field rank-${c.value}`} aria-hidden="true">
              {pips?.map(([x, y, flip], idx) => (
                <span
                  key={idx}
                  className={`card-pip ${flip ? "is-flipped" : ""}`}
                  style={{ left: `${x}%`, top: `${y}%` }}
                >
                  <SuitGlyph suit={c.suit} />
                </span>
              ))}
            </span>
          )}

          <span className={`card-corner bottom ${c.label === "10" ? "is-ten" : ""}`}>
            <span className="card-rank">{c.label}</span>
            <span className="card-corner-suit">
              <SuitGlyph suit={c.suit} />
            </span>
          </span>
          <span className="card-3d-glare" aria-hidden="true" />
        </span>
        <span className="card-3d-face card-3d-back" aria-hidden="true">
          <CardBackArt />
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
        className={`card-3d card-copag card-back is-facedown ${className}`.trim()}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={onClick}
        onPointerDown={onPointerDown}
        draggable={false}
      >
        <span className="card-3d-inner">
          <span className="card-3d-face card-3d-back card-3d-back-solo">
            <CardBackArt />
            <span className="card-3d-glare" aria-hidden="true" />
          </span>
        </span>
      </Button>
    </div>
  );
}
