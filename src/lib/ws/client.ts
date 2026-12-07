import type { HandMotion, HandMotionKind } from "@/lib/pife/types";
import {
  buildChannelKey,
  buildWsPath,
  type WsGame,
  type WsRoomSnapshot,
  type WsServerMessage,
} from "./protocol";

export type WsConnectionStatus = "connecting" | "connected" | "reconnecting" | "fallback";

export type WsAuthCredentials = {
  player_id: string;
  player_secret: string;
};

type PendingAck = {
  resolve: (id: string | null) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type WsChannelListener = {
  onStatus?: (status: WsConnectionStatus) => void;
  onRoomChanged?: (snapshot: WsRoomSnapshot) => void;
  onLobbiesChanged?: () => void;
  onMotion?: (userId: string, motion: HandMotion | null) => void;
  onReconnected?: () => void;
};

function makeWsUrl(game: WsGame, roomId?: string): string | null {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return null;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${buildWsPath(game, roomId)}`;
}

let reqSeq = 0;
function nextReqId(): string {
  reqSeq += 1;
  return `ws_${Date.now().toString(36)}_${reqSeq.toString(36)}`;
}

class WsChannelConnection {
  readonly key: string;
  readonly game: WsGame;
  readonly roomId: string | undefined;

  private ws: WebSocket | null = null;
  private status: WsConnectionStatus = "connecting";
  private auth: WsAuthCredentials | null = null;
  private listeners = new Set<WsChannelListener>();
  private pending = new Map<string, PendingAck>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private connectAttempts = 0;
  private hasConnectedOnce = false;
  private disposed = false;
  private openWaiters: Array<(ok: boolean) => void> = [];

  private readonly onOnlineBound: () => void;
  private readonly onOfflineBound: () => void;
  private readonly onVisibilityBound: () => void;

  constructor(game: WsGame, roomId?: string) {
    this.game = game;
    this.roomId = roomId;
    this.key = buildChannelKey(game, roomId);

    this.onOnlineBound = () => {
      if (this.disposed) return;
      this.connectAttempts = 0;
      if (!this.isOpen()) {
        this.connectNow();
      } else {
        this.notifyReconnected();
      }
    };
    this.onOfflineBound = () => {
      if (this.disposed) return;
      this.setStatus("reconnecting");
    };
    this.onVisibilityBound = () => {
      if (this.disposed || document.visibilityState !== "visible") return;
      if (!this.isOpen()) {
        this.connectAttempts = 0;
        this.connectNow();
      } else {
        this.sendRaw({ type: "heartbeat" });
        if (this.roomId) this.sendRaw({ type: "sync" });
        this.notifyReconnected();
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnlineBound);
      window.addEventListener("offline", this.onOfflineBound);
      document.addEventListener("visibilitychange", this.onVisibilityBound);
    }

    this.heartbeatTimer = setInterval(() => {
      if (this.disposed) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (!this.isOpen()) return;
      this.sendRaw({ type: "ping", ts: Date.now() });
      if (this.roomId && this.auth) {
        this.sendRaw({ type: "heartbeat" });
      }
    }, 8_000);

    this.connectNow();
  }

  getStatus(): WsConnectionStatus {
    return this.status;
  }

  isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  setAuth(creds: WsAuthCredentials | null): void {
    const changed =
      this.auth?.player_id !== creds?.player_id ||
      this.auth?.player_secret !== creds?.player_secret;
    this.auth = creds;
    if (changed && creds && this.isOpen()) {
      this.sendRaw({
        type: "auth",
        player_id: creds.player_id,
        player_secret: creds.player_secret,
      });
    }
  }

  subscribe(listener: WsChannelListener): () => void {
    this.listeners.add(listener);
    listener.onStatus?.(this.status);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.scheduleIdleDispose();
      }
    };
  }

  private idleDisposeTimer: ReturnType<typeof setTimeout> | null = null;

  private scheduleIdleDispose(): void {
    if (this.idleDisposeTimer) clearTimeout(this.idleDisposeTimer);
    this.idleDisposeTimer = setTimeout(() => {
      this.idleDisposeTimer = null;
      if (this.listeners.size === 0 && this.pending.size === 0) {
        this.dispose();
        activeChannels.delete(this.key);
      }
    }, 2_000);
  }

  cancelIdleDispose(): void {
    if (this.idleDisposeTimer) {
      clearTimeout(this.idleDisposeTimer);
      this.idleDisposeTimer = null;
    }
  }

  private setStatus(next: WsConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.listeners) {
      listener.onStatus?.(next);
    }
  }

  private notifyReconnected(): void {
    for (const listener of this.listeners) {
      listener.onReconnected?.();
    }
  }

  private flushOpenWaiters(ok: boolean): void {
    const waiters = this.openWaiters.splice(0, this.openWaiters.length);
    for (const resolve of waiters) resolve(ok);
  }

  private waitForOpen(timeoutMs = 1_200): Promise<boolean> {
    if (this.isOpen()) return Promise.resolve(true);
    if (this.status === "fallback" || this.disposed) return Promise.resolve(false);
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connectNow();
    }
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.openWaiters.indexOf(onReady);
        if (idx >= 0) this.openWaiters.splice(idx, 1);
        resolve(this.isOpen());
      }, timeoutMs);
      const onReady = (ok: boolean) => {
        clearTimeout(timer);
        resolve(ok);
      };
      this.openWaiters.push(onReady);
    });
  }

  private connectNow(): void {
    if (this.disposed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const url = makeWsUrl(this.game, this.roomId);
    if (!url) {
      this.setStatus("fallback");
      this.flushOpenWaiters(false);
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      this.setStatus("reconnecting");
      this.flushOpenWaiters(false);
      return;
    }

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.setStatus(this.hasConnectedOnce ? "reconnecting" : "connecting");

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.handleDisconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.disposed || this.ws !== socket) {
        socket.close();
        return;
      }
      const wasReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.connectAttempts = 0;
      this.setStatus("connected");

      if (this.auth) {
        this.sendRaw({
          type: "auth",
          player_id: this.auth.player_id,
          player_secret: this.auth.player_secret,
        });
      }
      this.flushOpenWaiters(true);
      if (wasReconnect) {
        this.notifyReconnected();
      }
    };

    socket.onmessage = (event) => {
      if (this.disposed || this.ws !== socket) return;
      this.handleMessage(String(event.data));
    };

    socket.onerror = () => {
      // `onclose` always fires after `onerror` in browsers
    };

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = null;
      }
      if (this.disposed) return;
      this.rejectAllPending(new Error("Conexão WebSocket interrompida."));
      this.flushOpenWaiters(false);
      this.handleDisconnect();
    };
  }

  private handleDisconnect(): void {
    this.connectAttempts += 1;
    // After 2 failed initial attempts without ever connecting, activate fallback polling while still retrying WS
    if (!this.hasConnectedOnce && this.connectAttempts >= 2) {
      this.setStatus("fallback");
    } else if (this.connectAttempts >= 4) {
      this.setStatus("fallback");
    } else {
      this.setStatus("reconnecting");
    }

    const backoffMs = Math.min(5_000, 400 * Math.pow(1.75, Math.min(this.connectAttempts - 1, 6)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectNow();
    }, backoffMs);
  }

  private rejectAllPending(error: Error): void {
    for (const [reqId, item] of this.pending) {
      clearTimeout(item.timer);
      item.reject(error);
      this.pending.delete(reqId);
    }
  }

  private handleMessage(raw: string): void {
    let msg: WsServerMessage;
    try {
      msg = JSON.parse(raw) as WsServerMessage;
    } catch {
      return;
    }

    if (msg.type === "ack") {
      const item = this.pending.get(msg.reqId);
      if (!item) return;
      clearTimeout(item.timer);
      this.pending.delete(msg.reqId);
      if (msg.ok) {
        item.resolve(msg.id);
      } else {
        item.reject(new Error(msg.error));
      }
      return;
    }

    if (msg.type === "room_changed") {
      for (const listener of this.listeners) {
        listener.onRoomChanged?.(msg);
      }
      return;
    }

    if (msg.type === "lobbies_changed") {
      for (const listener of this.listeners) {
        listener.onLobbiesChanged?.();
      }
      return;
    }

    if (msg.type === "motion") {
      for (const listener of this.listeners) {
        listener.onMotion?.(msg.user_id, msg.motion);
      }
    }
  }

  private sendRaw(payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  async sendAction(
    params: {
      action: string;
      room?: string;
      player_id: string;
      player_secret: string;
      payload?: Record<string, string | number | boolean>;
    },
    fallback?: () => Promise<string | null>,
  ): Promise<string | null> {
    this.setAuth({
      player_id: params.player_id,
      player_secret: params.player_secret,
    });

    const ready = await this.waitForOpen(900);
    if (!ready || !this.isOpen()) {
      if (fallback) return fallback();
      throw new Error("Sem conexão em tempo real com o servidor.");
    }

    const reqId = nextReqId();
    return new Promise<string | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error("Tempo esgotado aguardando confirmação da jogada."));
      }, 12_000);

      this.pending.set(reqId, { resolve, reject, timer });

      const sent = this.sendRaw({
        type: "action",
        reqId,
        action: params.action,
        ...(params.room ? { room: params.room } : {}),
        player_id: params.player_id,
        player_secret: params.player_secret,
        ...(params.payload && Object.keys(params.payload).length > 0
          ? { payload: params.payload }
          : {}),
      });

      if (!sent) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        if (fallback) {
          void fallback().then(resolve, reject);
        } else {
          reject(new Error("Não foi possível enviar a ação via WebSocket."));
        }
      }
    });
  }

  sendMotion(
    params: {
      kind: HandMotionKind;
      from_idx?: number;
      to_idx?: number;
      seq?: number;
      player_id: string;
      player_secret: string;
    },
    fallback?: () => Promise<unknown>,
  ): void {
    this.setAuth({
      player_id: params.player_id,
      player_secret: params.player_secret,
    });
    const sent = this.sendRaw({
      type: "motion",
      kind: params.kind,
      ...(params.from_idx !== undefined ? { from_idx: params.from_idx } : {}),
      ...(params.to_idx !== undefined ? { to_idx: params.to_idx } : {}),
      ...(params.seq !== undefined ? { seq: params.seq } : {}),
    });
    if (!sent && fallback) {
      void fallback();
    }
  }

  requestSync(): void {
    this.sendRaw({ type: "sync" });
  }

  dispose(): void {
    this.disposed = true;
    if (this.idleDisposeTimer) clearTimeout(this.idleDisposeTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.rejectAllPending(new Error("Canal WebSocket encerrado."));
    this.flushOpenWaiters(false);

    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnlineBound);
      window.removeEventListener("offline", this.onOfflineBound);
      document.removeEventListener("visibilitychange", this.onVisibilityBound);
    }

    if (this.ws) {
      try {
        this.ws.close(1000, "Client closed");
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}

const activeChannels = new Map<string, WsChannelConnection>();

export function acquireWsChannel(game: WsGame, roomId?: string): WsChannelConnection {
  const key = buildChannelKey(game, roomId);
  let channel = activeChannels.get(key);
  if (!channel) {
    channel = new WsChannelConnection(game, roomId);
    activeChannels.set(key, channel);
  } else {
    channel.cancelIdleDispose();
  }
  return channel;
}
