import type {
  CommandDescriptor,
  DevPulseEventType,
  RemoteAction,
  SessionInfo,
} from './protocol';

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export type ActionHandler = (action: RemoteAction) => void | Promise<void>;

export interface CommandSpec extends CommandDescriptor {
  handler: (args?: Record<string, unknown>) => unknown | Promise<unknown>;
}

export interface PluginContext {
  send<TPayload>(type: DevPulseEventType, payload: TPayload): void;
  onAction(actionType: RemoteAction['type'], handler: ActionHandler): () => void;
  registerCommand(command: CommandSpec): () => void;
  getSessionInfo(): SessionInfo;
  isConnected(): boolean;
}

export interface DevPulsePlugin {
  name: string;
  setup(context: PluginContext): void | (() => void);
}

export interface DevPulseConfig {
  appName?: string;
  host?: string;
  port?: number;
  enabled?: boolean;
  maxQueueSize?: number;
  reconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  plugins?: DevPulsePlugin[];
  webSocketFactory?: WebSocketFactory;
}

export interface BenchmarkHandle {
  step(label: string): void;
  stop(): void;
}

export interface DevPulseApi {
  connect(): DevPulseApi;
  disconnect(): void;
  use(plugin: DevPulsePlugin): DevPulseApi;
  isConnected(): boolean;
  log(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  sendState(storeName: string, state: unknown, actionName?: string): void;
  sendCustom(name: string, data?: unknown): void;
  benchmark(name: string): BenchmarkHandle;
  registerCommand(command: CommandSpec): () => void;
}
