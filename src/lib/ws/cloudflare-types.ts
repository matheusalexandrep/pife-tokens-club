export interface CfWebSocket {
  accept(): void;
  send(message: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

export interface CfSqlStorageCursor<T = Record<string, unknown>> {
  toArray(): T[];
}

export interface CfSqlStorage {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): CfSqlStorageCursor<T>;
}

export interface CfDurableObjectStorage {
  readonly sql: CfSqlStorage;
  getAlarm(): Promise<number | null>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  deleteAlarm(): Promise<void>;
}

export interface CfDurableObjectState {
  readonly storage: CfDurableObjectStorage;
  acceptWebSocket(ws: CfWebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
  waitUntil(promise: Promise<unknown>): void;
}

export interface CfDurableObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface CfDurableObjectId {
  toString(): string;
}

export interface CfDurableObjectNamespace {
  idFromName(name: string): CfDurableObjectId;
  get(id: CfDurableObjectId): CfDurableObjectStub;
}

export interface CloudflareWorkerEnv {
  ROOM_HUB?: CfDurableObjectNamespace;
  DATABASE_URL?: string;
  NEON_DATABASE_URL?: string;
}

export interface CfWebSocketPairConstructor {
  new (): { 0: CfWebSocket; 1: CfWebSocket };
}
