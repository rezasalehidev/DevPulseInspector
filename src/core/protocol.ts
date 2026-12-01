export type ClientRole = 'device' | 'dashboard';

export type LogLevel = 'debug' | 'log' | 'info' | 'warn' | 'error';

export type DevPulseEventType =
  | 'log'
  | 'network'
  | 'state'
  | 'storage'
  | 'inspector'
  | 'performance'
  | 'benchmark'
  | 'command'
  | 'error'
  | 'custom';

export interface SessionInfo {
  sessionId: string;
  appName: string;
  platform: string;
  platformVersion?: string;
  deviceName?: string;
  reactNativeVersion?: string;
  connectedAt: number;
}

export interface LogPayload {
  level: LogLevel;
  message: string;
  args: unknown[];
  source?: string;
}

export interface ErrorPayload {
  name: string;
  message: string;
  stack?: string;
  isFatal: boolean;
}

export interface NetworkRequestPayload {
  requestId: string;
  phase: 'start' | 'complete' | 'error';
  method: string;
  url: string;
  headers: Record<string, string>;
  requestBody?: unknown;
  status?: number;
  statusText?: string;
  responseHeaders?: Record<string, string>;
  responseBody?: unknown;
  durationMs?: number;
  responseSizeBytes?: number;
  errorMessage?: string;
  graphqlOperation?: string;
  transport: 'fetch' | 'xhr';
}

export interface StateSnapshotPayload {
  storeName: string;
  actionName?: string;
  state: unknown;
  previousState?: unknown;
}

export interface StorageEntry {
  key: string;
  value: string | null;
}

export interface StorageSyncPayload {
  kind: 'snapshot' | 'updated' | 'removed' | 'cleared' | 'error';
  adapterName: string;
  entries?: StorageEntry[];
  key?: string;
  errorMessage?: string;
}

export interface BoxBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InspectorNode {
  id: string;
  name: string;
  kind: 'component' | 'host' | 'text';
  key?: string;
  props: Record<string, unknown>;
  style?: Record<string, unknown>;
  bounds?: BoxBounds;
  source?: {
    fileName: string;
    lineNumber?: number;
    columnNumber?: number;
  };
  children: InspectorNode[];
}

export interface InspectorPayload {
  kind: 'tree' | 'selected' | 'inspectModeChanged' | 'styleUpdated';
  inspectMode?: boolean;
  selectedNodeId?: string | null;
  nodeCount?: number;
  tree?: InspectorNode | null;
  selectedNode?: InspectorNode | null;
}

export interface PerformanceSample {
  fps: number;
  droppedFrames: number;
  frameTimeMs: number;
}

export interface BenchmarkPayload {
  name: string;
  steps: Array<{ label: string; elapsedMs: number; deltaMs: number }>;
  totalMs: number;
}

export interface CommandDescriptor {
  id: string;
  title: string;
  description?: string;
  args?: Array<{
    name: string;
    type: 'string' | 'number' | 'boolean';
    required?: boolean;
    defaultValue?: string | number | boolean;
  }>;
}

export interface CommandPayload {
  kind: 'registry' | 'result';
  commands?: CommandDescriptor[];
  commandId?: string;
  ok?: boolean;
  output?: unknown;
  errorMessage?: string;
}

export interface CustomEventPayload {
  name: string;
  data?: unknown;
}

export interface DevPulseEnvelope<TPayload = unknown> {
  id: string;
  type: DevPulseEventType;
  timestamp: number;
  sessionId: string;
  payload: TPayload;
}

export type RemoteAction =
  | { type: 'inspector.toggle'; active: boolean }
  | { type: 'inspector.refreshTree' }
  | { type: 'inspector.highlightNode'; nodeId: string | null }
  | { type: 'inspector.updateStyle'; nodeId: string; stylePatch: Record<string, unknown> }
  | { type: 'inspector.clearStyleOverrides'; nodeId?: string }
  | { type: 'storage.list' }
  | { type: 'storage.set'; key: string; value: string }
  | { type: 'storage.remove'; key: string }
  | { type: 'storage.clear' }
  | {
      type: 'network.replay';
      requestId: string;
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
    }
  | { type: 'command.execute'; commandId: string; args?: Record<string, unknown> };

export type HubMessage =
  | { kind: 'hello'; role: ClientRole; session?: SessionInfo }
  | { kind: 'event'; envelope: DevPulseEnvelope }
  | { kind: 'action'; targetSessionId: string; action: RemoteAction }
  | { kind: 'sessions'; sessions: SessionInfo[] }
  | { kind: 'history'; sessionId: string; events: DevPulseEnvelope[] }
  | { kind: 'ping'; timestamp: number }
  | { kind: 'pong'; timestamp: number };

export function isHubMessage(value: unknown): value is HubMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return typeof candidate.kind === 'string';
}
