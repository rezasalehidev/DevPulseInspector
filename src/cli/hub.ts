import {
  isHubMessage,
  type DevPulseEnvelope,
  type HubMessage,
  type RemoteAction,
  type SessionInfo,
} from '../core/protocol';
import { RingBuffer } from '../core/ring-buffer';

export const DEFAULT_HUB_HISTORY_SIZE = 1000;

export interface HubSocket {
  readonly readyState: number;
  send(data: string): void;
}

const WS_OPEN = 1;

interface ConnectedDevice {
  socket: HubSocket;
  session: SessionInfo;
}

export class DevPulseHub {
  private readonly devicesBySocket = new Map<HubSocket, SessionInfo>();
  private readonly socketsBySessionId = new Map<string, ConnectedDevice>();
  private readonly dashboards = new Set<HubSocket>();
  private readonly historyBySession = new Map<string, RingBuffer<DevPulseEnvelope>>();
  private readonly historyCapacity: number;

  constructor(historyCapacity = DEFAULT_HUB_HISTORY_SIZE) {
    this.historyCapacity = historyCapacity;
  }

  getSessions(): SessionInfo[] {
    return Array.from(this.socketsBySessionId.values()).map((entry) => entry.session);
  }

  getHistory(sessionId: string): DevPulseEnvelope[] {
    return this.historyBySession.get(sessionId)?.toArray() ?? [];
  }

  getDashboardCount(): number {
    return this.dashboards.size;
  }

  handleMessage(socket: HubSocket, rawMessage: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }

    if (!isHubMessage(parsed)) {
      return;
    }

    switch (parsed.kind) {
      case 'hello':
        this.handleHello(socket, parsed);
        break;
      case 'event':
        this.handleEvent(parsed.envelope);
        break;
      case 'action':
        this.forwardAction(parsed.targetSessionId, parsed.action);
        break;
      case 'ping':
        this.sendToSocket(socket, { kind: 'pong', timestamp: parsed.timestamp });
        break;
      default:
        break;
    }
  }

  handleDisconnect(socket: HubSocket): void {
    if (this.dashboards.delete(socket)) {
      return;
    }
    const session = this.devicesBySocket.get(socket);
    if (!session) {
      return;
    }
    this.devicesBySocket.delete(socket);
    const current = this.socketsBySessionId.get(session.sessionId);
    if (current?.socket === socket) {
      this.socketsBySessionId.delete(session.sessionId);
    }
    this.broadcastSessions();
  }

  private handleHello(
    socket: HubSocket,
    message: Extract<HubMessage, { kind: 'hello' }>,
  ): void {
    if (message.role === 'dashboard') {
      this.dashboards.add(socket);
      const sessions = this.getSessions();
      this.sendToSocket(socket, { kind: 'sessions', sessions });
      for (const session of sessions) {
        const events = this.getHistory(session.sessionId);
        if (events.length > 0) {
          this.sendToSocket(socket, {
            kind: 'history',
            sessionId: session.sessionId,
            events,
          });
        }
      }
      return;
    }

    if (message.role === 'device' && message.session) {
      this.devicesBySocket.set(socket, message.session);
      this.socketsBySessionId.set(message.session.sessionId, {
        socket,
        session: message.session,
      });
      if (!this.historyBySession.has(message.session.sessionId)) {
        this.historyBySession.set(
          message.session.sessionId,
          new RingBuffer<DevPulseEnvelope>(this.historyCapacity),
        );
      }
      this.broadcastSessions();
    }
  }

  private handleEvent(envelope: DevPulseEnvelope): void {
    let buffer = this.historyBySession.get(envelope.sessionId);
    if (!buffer) {
      buffer = new RingBuffer<DevPulseEnvelope>(this.historyCapacity);
      this.historyBySession.set(envelope.sessionId, buffer);
    }
    buffer.push(envelope);
    this.broadcastToDashboards({ kind: 'event', envelope });
  }

  private forwardAction(targetSessionId: string, action: RemoteAction): void {
    const target = this.socketsBySessionId.get(targetSessionId);
    if (!target) {
      return;
    }
    this.sendToSocket(target.socket, {
      kind: 'action',
      targetSessionId,
      action,
    });
  }

  private broadcastSessions(): void {
    this.broadcastToDashboards({
      kind: 'sessions',
      sessions: this.getSessions(),
    });
  }

  private broadcastToDashboards(message: HubMessage): void {
    const serialized = JSON.stringify(message);
    for (const dashboard of this.dashboards) {
      if (dashboard.readyState === WS_OPEN) {
        dashboard.send(serialized);
      }
    }
  }

  private sendToSocket(socket: HubSocket, message: HubMessage): void {
    if (socket.readyState === WS_OPEN) {
      socket.send(JSON.stringify(message));
    }
  }
}
