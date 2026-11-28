import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

const STORAGE_KEY = "pife_club_player_v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PlayerIdentity = {
  id: string;
  secret: string;
  name: string;
};

type PlayerContextValue = {
  player: PlayerIdentity | null;
  ready: boolean;
  hasName: boolean;
  setName: (rawName: string) => PlayerIdentity | null;
};

const PlayerContext = createContext<PlayerContextValue>({
  player: null,
  ready: false,
  hasName: false,
  setName: () => null,
});

function createIdentity(name = ""): PlayerIdentity {
  return {
    id: crypto.randomUUID(),
    secret: crypto.randomUUID(),
    name,
  };
}

function readStoredIdentity(): PlayerIdentity {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerIdentity>;
      if (
        typeof parsed.id === "string" &&
        UUID_RE.test(parsed.id) &&
        typeof parsed.secret === "string" &&
        UUID_RE.test(parsed.secret)
      ) {
        return {
          id: parsed.id,
          secret: parsed.secret,
          name: typeof parsed.name === "string" ? parsed.name.trim().slice(0, 24) : "",
        };
      }
    }
  } catch {
    // Ignore storage read errors and create a fresh session identity.
  }
  const fresh = createIdentity();
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage write errors in restricted browsing modes.
  }
  return fresh;
}

export const usePlayer = () => useContext(PlayerContext);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [player, setPlayer] = useState<PlayerIdentity | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const loaded = readStoredIdentity();
    setPlayer(loaded);
    setReady(true);
  }, []);

  const setName = useCallback((rawName: string) => {
    const clean = rawName.trim().slice(0, 24);
    let updated: PlayerIdentity | null = null;
    setPlayer((current) => {
      const base = current ?? createIdentity();
      updated = { ...base, name: clean };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage write errors.
      }
      return updated;
    });
    return updated;
  }, []);

  const hasName = (player?.name.trim().length ?? 0) >= 2;

  return (
    <PlayerContext.Provider value={{ player, ready, hasName, setName }}>
      {children}
    </PlayerContext.Provider>
  );
}
