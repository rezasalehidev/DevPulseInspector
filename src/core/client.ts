import {
  DEFAULT_DEVPULSE_PORT,
  createSessionInfo,
  detectReactNativeEnvironment,
  resolveDevHost,
} from './host';
import {
  isHubMessage,
  type CommandDescriptor,
  type CommandPayload,
  type CustomEventPayload,
  type DevPulseEnvelope,
  type DevPulseEventType,
  type HubMessage,
  type LogLevel,
  type LogPayload,
  type RemoteAction,
  type SessionInfo,
  type StateSnapshotPayload,
} from './protocol';
import { DEFAULT_RING_BUFFER_CAPACITY, RingBuffer } from './ring-buffer';
import { safeJsonStringify, safeSerialize } from './serialize';
import type {
  ActionHandler,
  BenchmarkHandle,
  CommandSpec,
  DevPulseApi,
  DevPulseConfig,
  DevPulsePlugin,
  PluginContext,
  WebSocketFactory,
  WebSocketLike,
} from './types';

const WS_OPEN_STATE = 1;
const DEFAULT_RECONNECT_DELAY_MS = 1000;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 15000;
const BACKOFF_MULTIPLIER = 1.6;
const DEFAULT_APP_NAME = 'ReactNativeApp';

let idCounter = 0;

export function createUniqueId(prefix = 'dp'): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

function formatMessageArg(arg: unknown): string {
  if (typeof arg === 'string') {
    return arg;
  }
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}`;
  }
  return safeJsonStringify(arg);
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  const GlobalWs = (globalThis as { WebSocket?: new (targetUrl: string) => WebSocketLike }).WebSocket;
  if (!GlobalWs) {
    throw new Error('Global WebSocket is not available in this environment.');
  }
  return new GlobalWs(url);
}

function isDevRuntime(): boolean {
  const devFlag = (globalThis as { __DEV__?: boolean }).__DEV__;
  if (typeof devFlag === 'boolean') {
    return devFlag;
  }
  const nodeEnv = (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env
    ?.NODE_ENV;
  return nodeEnv !== 'production';
}

export class DevPulseClient implements DevPulseApi {
  private readonly host: string;
  private readonly port: number;
  private readonly enabled: boolean;
  private readonly reconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly webSocketFactory: WebSocketFactory;
  private readonly queue: RingBuffer<DevPulseEnvelope>;
  private readonly sessionInfo: SessionInfo;
  private readonly actionHandlers = new Map<RemoteAction['type'], Set<ActionHandler>>();
  private readonly commands = new Map<string, CommandSpec>();
  private readonly pluginCleanups: Array<() => void> = [];
  private readonly installedPlugins = new Set<string>();

  private socket: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private currentDelayMs: number;
  private manuallyDisconnected = false;

  constructor(config: DevPulseConfig = {}) {
    const env = detectReactNativeEnvironment();
    this.host = config.host ?? resolveDevHost(env);
    this.port = config.port ?? DEFAULT_DEVPULSE_PORT;
    this.enabled = config.enabled ?? isDevRuntime();
    this.reconnectDelayMs = config.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs = config.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;
    this.currentDelayMs = this.reconnectDelayMs;
    this.webSocketFactory = config.webSocketFactory ?? defaultWebSocketFactory;
    this.queue = new RingBuffer<DevPulseEnvelope>(config.maxQueueSize ?? DEFAULT_RING_BUFFER_CAPACITY);
    this.sessionInfo = createSessionInfo(
      createUniqueId('sess'),
      config.appName ?? DEFAULT_APP_NAME,
      env,
    );

    if (config.plugins) {
      for (const plugin of config.plugins) {
        this.use(plugin);
      }
    }
  }

  getSocketUrl(): string {
    return `ws://${this.host}:${this.port}/ws`;
  }

  getSessionInfo(): SessionInfo {
    return this.sessionInfo;
  }

  isConnected(): boolean {
    return this.socket !== null && this.socket.readyState === WS_OPEN_STATE;
  }

  use(plugin: DevPulsePlugin): DevPulseApi {
    if (!this.enabled || this.installedPlugins.has(plugin.name)) {
      return this;
    }
    this.installedPlugins.add(plugin.name);

    const context: PluginContext = {
      send: (type, payload) => this.sendEvent(type, payload),
      onAction: (actionType, handler) => this.onAction(actionType, handler),
      registerCommand: (command) => this.registerCommand(command),
      getSessionInfo: () => this.getSessionInfo(),
      isConnected: () => this.isConnected(),
    };

    const cleanup = plugin.setup(context);
    if (typeof cleanup === 'function') {
      this.pluginCleanups.push(cleanup);
    }
    return this;
  }

  connect(): DevPulseApi {
    if (!this.enabled) {
      return this;
    }
    this.manuallyDisconnected = false;
    this.clearReconnectTimer();
    this.openSocket();
    return this;
  }

  disconnect(): void {
    this.manuallyDisconnected = true;
    this.clearReconnectTimer();
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close();
      this.socket = null;
    }
    for (const cleanup of this.pluginCleanups.splice(0)) {
      cleanup();
    }
    this.installedPlugins.clear();
  }

  log(...args: unknown[]): void {
    this.sendLog('log', args);
  }

  info(...args: unknown[]): void {
    this.sendLog('info', args);
  }

  warn(...args: unknown[]): void {
    this.sendLog('warn', args);
  }

  error(...args: unknown[]): void {
    this.sendLog('error', args);
  }

  sendState(storeName: string, state: unknown, actionName?: string): void {
    const payload: StateSnapshotPayload = {
      storeName,
      actionName,
      state: safeSerialize(state),
    };
    this.sendEvent('state', payload);
  }

  sendCustom(name: string, data?: unknown): void {
    const payload: CustomEventPayload = {
      name,
      data: data === undefined ? undefined : safeSerialize(data),
    };
    this.sendEvent('custom', payload);
  }

  benchmark(name: string): BenchmarkHandle {
    const startTime = Date.now();
    let lastTime = startTime;
    const steps: Array<{ label: string; elapsedMs: number; deltaMs: number }> = [];

    return {
      step: (label: string) => {
        const now = Date.now();
        steps.push({
          label,
          elapsedMs: now - startTime,
          deltaMs: now - lastTime,
        });
        lastTime = now;
      },
      stop: () => {
        const totalMs = Date.now() - startTime;
        this.sendEvent('benchmark', { name, steps, totalMs });
      },
    };
  }

  registerCommand(command: CommandSpec): () => void {
    this.commands.set(command.id, command);
    this.publishCommandRegistry();
    return () => {
      this.commands.delete(command.id);
      this.publishCommandRegistry();
    };
  }

  onAction(actionType: RemoteAction['type'], handler: ActionHandler): () => void {
    let listeners = this.actionHandlers.get(actionType);
    if (!listeners) {
      listeners = new Set<ActionHandler>();
      this.actionHandlers.set(actionType, listeners);
    }
    listeners.add(handler);
    return () => {
      listeners?.delete(handler);
    };
  }

  sendEvent<TPayload>(type: DevPulseEventType, payload: TPayload): void {
    if (!this.enabled) {
      return;
    }

    const envelope: DevPulseEnvelope = {
      id: createUniqueId('evt'),
      type,
      timestamp: Date.now(),
      sessionId: this.sessionInfo.sessionId,
      payload: safeSerialize(payload),
    };

    if (this.isConnected()) {
      this.transmit({ kind: 'event', envelope });
      return;
    }
    this.queue.push(envelope);
  }

  private sendLog(level: LogLevel, args: unknown[]): void {
    if (!this.enabled) {
      return;
    }
    const message = args.map(formatMessageArg).join(' ');
    const payload: LogPayload = {
      level,
      message,
      args: args.map((item) => safeSerialize(item)),
    };
    this.sendEvent('log', payload);
  }

  private openSocket(): void {
    if (this.socket) {
      return;
    }

    let ws: WebSocketLike;
    try {
      ws = this.webSocketFactory(this.getSocketUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;
    ws.onopen = () => {
      this.currentDelayMs = this.reconnectDelayMs;
      this.transmit({
        kind: 'hello',
        role: 'device',
        session: this.sessionInfo,
      });
      this.flushQueue();
      this.publishCommandRegistry();
    };

    ws.onmessage = (event) => {
      this.handleRawMessage(event.data);
    };

    ws.onerror = () => {
      // Close handler triggers reconnect cleanly.
    };

    ws.onclose = () => {
      this.socket = null;
      if (!this.manuallyDisconnected) {
        this.scheduleReconnect();
      }
    };
  }

  private transmit(message: HubMessage): void {
    if (!this.socket || this.socket.readyState !== WS_OPEN_STATE) {
      return;
    }
    try {
      this.socket.send(safeJsonStringify(message));
    } catch {
      // Never crash the host React Native app on telemetry failure.
    }
  }

  private flushQueue(): void {
    const pending = this.queue.drain();
    for (const envelope of pending) {
      this.transmit({ kind: 'event', envelope });
    }
  }

  private publishCommandRegistry(): void {
    if (!this.isConnected()) {
      return;
    }
    const descriptors: CommandDescriptor[] = Array.from(this.commands.values()).map((cmd) => ({
      id: cmd.id,
      title: cmd.title,
      description: cmd.description,
      args: cmd.args,
    }));
    const payload: CommandPayload = {
      kind: 'registry',
      commands: descriptors,
    };
    this.sendEvent('command', payload);
  }

  private handleRawMessage(rawData: unknown): void {
    if (typeof rawData !== 'string') {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    if (!isHubMessage(parsed)) {
      return;
    }
    if (parsed.kind === 'ping') {
      this.transmit({ kind: 'pong', timestamp: parsed.timestamp });
      return;
    }
    if (parsed.kind === 'action') {
      void this.dispatchAction(parsed.action);
    }
  }

  private async dispatchAction(action: RemoteAction): Promise<void> {
    if (action.type === 'command.execute') {
      await this.executeRegisteredCommand(action.commandId, action.args);
      return;
    }

    const listeners = this.actionHandlers.get(action.type);
    if (!listeners) {
      return;
    }
    for (const handler of listeners) {
      try {
        await handler(action);
      } catch {
        // Isolate plugin action failures.
      }
    }
  }

  private async executeRegisteredCommand(
    commandId: string,
    args?: Record<string, unknown>,
  ): Promise<void> {
    const command = this.commands.get(commandId);
    if (!command) {
      const missingPayload: CommandPayload = {
        kind: 'result',
        commandId,
        ok: false,
        errorMessage: `Command "${commandId}" is not registered.`,
      };
      this.sendEvent('command', missingPayload);
      return;
    }

    try {
      const output = await command.handler(args);
      const okPayload: CommandPayload = {
        kind: 'result',
        commandId,
        ok: true,
        output: safeSerialize(output),
      };
      this.sendEvent('command', okPayload);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const failPayload: CommandPayload = {
        kind: 'result',
        commandId,
        ok: false,
        errorMessage,
      };
      this.sendEvent('command', failPayload);
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyDisconnected || this.reconnectTimer !== null) {
      return;
    }
    const delay = this.currentDelayMs;
    this.currentDelayMs = Math.min(
      Math.round(this.currentDelayMs * BACKOFF_MULTIPLIER),
      this.maxReconnectDelayMs,
    );

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export function createDevPulseClient(config?: DevPulseConfig): DevPulseClient {
  return new DevPulseClient(config);
}
