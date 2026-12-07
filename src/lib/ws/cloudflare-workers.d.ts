declare module "cloudflare:workers" {
  import type { CfDurableObjectState, CfWebSocket } from "./cloudflare-types";

  export class DurableObject<Env = Record<string, unknown>> {
    protected readonly ctx: CfDurableObjectState;
    protected readonly env: Env;
    constructor(ctx: CfDurableObjectState, env: Env);
    fetch?(request: Request): Response | Promise<Response>;
    alarm?(): void | Promise<void>;
    webSocketMessage?(ws: CfWebSocket, message: string | ArrayBuffer): void | Promise<void>;
    webSocketClose?(
      ws: CfWebSocket,
      code: number,
      reason: string,
      wasClean: boolean,
    ): void | Promise<void>;
    webSocketError?(ws: CfWebSocket, error: unknown): void | Promise<void>;
  }
}
