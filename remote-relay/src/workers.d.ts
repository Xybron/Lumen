// The part of Cloudflare's runtime this package uses. Their own types would be another download.

interface ResponseInit { webSocket?: WebSocket }
interface WebSocket {
  accept(): void;
  /** Kept with the socket while the object sleeps. At most 16 KB. */
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): any;
}
declare const WebSocketPair: { new (): { 0: WebSocket; 1: WebSocket } };
declare class WebSocketRequestResponsePair { constructor(request: string, response: string) }

interface DurableObjectState {
  /** The name it was called by: the station's route. */
  readonly id: { readonly name?: string };
  acceptWebSocket(socket: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
  getWebSocketAutoResponseTimestamp(socket: WebSocket): Date | null;
  /** Ends everything this object is doing, with all its connections. It starts again with the next event. */
  abort(reason?: string): void;
  storage: {
    kv: { get(key: string): any; put(key: string, value: unknown): void; delete(key: string): boolean };
    getAlarm(): Promise<number | null>;
    setAlarm(at: number): Promise<void>;
  };
}
interface DurableObjectNamespace<Stub> { getByName(name: string): Stub }

interface RelayEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  STATION: DurableObjectNamespace<{ fetch(request: Request): Promise<Response> }>;
  BUDGET: DurableObjectNamespace<{ take(): Promise<boolean> }>;
  /** All that one address opens, or all that is opened at one route. ROUTE: what one address opens at one route. */
  ADDRESS: { limit(options: { key: string }): Promise<{ success: boolean }> };
  ROUTE: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** Public keys of Lumen's cloud, separated by commas. None: no station gets in. */
  PASS_KEYS: string;
  /** 'on' hands out TURN passwords, which cost money when they are used. */
  TURN: string;
  TURN_DAILY: string;
  TURN_TOTAL: string;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}

declare module 'cloudflare:workers' {
  export class DurableObject {
    constructor(ctx: DurableObjectState, env: RelayEnv);
    protected ctx: DurableObjectState;
    protected env: RelayEnv;
  }
}
