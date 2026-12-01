import type { BoxBounds, InspectorNode, InspectorPayload } from '../../core/protocol';
import type { DevPulsePlugin, PluginContext } from '../../core/types';
import {
  applyLiveStylePatch,
  buildInspectorTree,
  hitTestNodeBounds,
  measureFiberBounds,
  type FiberLike,
  type MeasuredNodeCandidate,
} from './fiber';

export interface InspectorOverlayState {
  inspectMode: boolean;
  selectedNodeId: string | null;
  highlightBounds: BoxBounds | null;
  highlightLabel: string | null;
}

type OverlayListener = (state: InspectorOverlayState) => void;

export class InspectorBridge {
  private context: PluginContext | null = null;
  private getRootFiber: (() => FiberLike | null) | null = null;
  private fiberMap = new Map<string, FiberLike>();
  private nodeMap = new Map<string, InspectorNode>();
  private styleOverrides = new Map<string, Record<string, unknown>>();
  private listeners = new Set<OverlayListener>();

  private state: InspectorOverlayState = {
    inspectMode: false,
    selectedNodeId: null,
    highlightBounds: null,
    highlightLabel: null,
  };

  attachContext(context: PluginContext): () => void {
    this.context = context;
    return () => {
      if (this.context === context) {
        this.context = null;
      }
    };
  }

  registerRoot(getter: () => FiberLike | null): () => void {
    this.getRootFiber = getter;
    this.refreshTree();
    return () => {
      if (this.getRootFiber === getter) {
        this.getRootFiber = null;
      }
    };
  }

  getOverlayState(): InspectorOverlayState {
    return this.state;
  }

  subscribe(listener: OverlayListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setInspectMode(active: boolean): void {
    this.updateOverlayState({
      ...this.state,
      inspectMode: active,
      highlightBounds: active ? this.state.highlightBounds : null,
      highlightLabel: active ? this.state.highlightLabel : null,
    });
    this.sendInspectorEvent({
      kind: 'inspectModeChanged',
      inspectMode: active,
    });
    if (active) {
      this.refreshTree();
    }
  }

  refreshTree(): void {
    const rootFiber = this.getRootFiber?.() ?? null;
    const result = buildInspectorTree(rootFiber, this.styleOverrides);
    this.fiberMap = result.fiberMap;
    this.nodeMap = result.nodeMap;

    this.sendInspectorEvent({
      kind: 'tree',
      inspectMode: this.state.inspectMode,
      selectedNodeId: this.state.selectedNodeId,
      nodeCount: result.nodeCount,
      tree: result.tree,
    });
  }

  async highlightNode(nodeId: string | null): Promise<void> {
    if (!nodeId) {
      this.updateOverlayState({
        ...this.state,
        selectedNodeId: null,
        highlightBounds: null,
        highlightLabel: null,
      });
      return;
    }

    const fiber = this.fiberMap.get(nodeId);
    const node = this.nodeMap.get(nodeId);
    if (!fiber || !node) {
      this.updateOverlayState({
        ...this.state,
        selectedNodeId: nodeId,
        highlightBounds: null,
        highlightLabel: null,
      });
      return;
    }

    const bounds = await measureFiberBounds(fiber);
    const enrichedNode: InspectorNode = bounds ? { ...node, bounds } : node;
    const label = bounds ? `${node.name} (${bounds.width}×${bounds.height})` : node.name;

    this.updateOverlayState({
      ...this.state,
      selectedNodeId: nodeId,
      highlightBounds: bounds ?? null,
      highlightLabel: bounds ? label : null,
    });

    this.sendInspectorEvent({
      kind: 'selected',
      selectedNodeId: nodeId,
      selectedNode: enrichedNode,
    });
  }

  updateStyle(nodeId: string, stylePatch: Record<string, unknown>): void {
    const existing = this.styleOverrides.get(nodeId) ?? {};
    const nextOverride = { ...existing, ...stylePatch };
    this.styleOverrides.set(nodeId, nextOverride);

    const fiber = this.fiberMap.get(nodeId);
    if (fiber) {
      applyLiveStylePatch(fiber, nextOverride);
    }

    this.refreshTree();
    void this.highlightNode(nodeId);
  }

  clearStyleOverrides(nodeId?: string): void {
    if (nodeId) {
      this.styleOverrides.delete(nodeId);
    } else {
      this.styleOverrides.clear();
    }
    this.refreshTree();
  }

  async inspectAtPoint(tapX: number, tapY: number): Promise<void> {
    this.refreshTree();

    const candidates: MeasuredNodeCandidate[] = [];
    const measurements: Array<Promise<void>> = [];

    for (const [nodeId, fiber] of this.fiberMap.entries()) {
      const node = this.nodeMap.get(nodeId);
      if (!node || node.kind !== 'host') continue;
      const depth = nodeId.split('.').length;

      measurements.push(
        measureFiberBounds(fiber).then((bounds) => {
          if (bounds) {
            candidates.push({ node, bounds, depth });
          }
        }),
      );
    }

    await Promise.all(measurements);
    const hit = hitTestNodeBounds(candidates, tapX, tapY);
    if (!hit) {
      return;
    }

    const enrichedNode: InspectorNode = {
      ...hit.node,
      bounds: hit.bounds,
    };

    this.updateOverlayState({
      ...this.state,
      selectedNodeId: hit.node.id,
      highlightBounds: hit.bounds,
      highlightLabel: `${hit.node.name} (${hit.bounds.width}×${hit.bounds.height})`,
    });

    this.sendInspectorEvent({
      kind: 'selected',
      selectedNodeId: hit.node.id,
      selectedNode: enrichedNode,
    });
  }

  private sendInspectorEvent(payload: InspectorPayload): void {
    this.context?.send('inspector', payload);
  }

  private updateOverlayState(next: InspectorOverlayState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export const inspectorBridge = new InspectorBridge();

export function inspectorPlugin(bridge: InspectorBridge = inspectorBridge): DevPulsePlugin {
  return {
    name: 'inspector',
    setup(context) {
      const detachContext = bridge.attachContext(context);

      const unsubToggle = context.onAction('inspector.toggle', (action) => {
        if (action.type !== 'inspector.toggle') return;
        bridge.setInspectMode(action.active);
      });

      const unsubRefresh = context.onAction('inspector.refreshTree', () => {
        bridge.refreshTree();
      });

      const unsubHighlight = context.onAction('inspector.highlightNode', (action) => {
        if (action.type !== 'inspector.highlightNode') return;
        void bridge.highlightNode(action.nodeId);
      });

      const unsubStyle = context.onAction('inspector.updateStyle', (action) => {
        if (action.type !== 'inspector.updateStyle') return;
        bridge.updateStyle(action.nodeId, action.stylePatch);
      });

      const unsubClearStyle = context.onAction('inspector.clearStyleOverrides', (action) => {
        if (action.type !== 'inspector.clearStyleOverrides') return;
        bridge.clearStyleOverrides(action.nodeId);
      });

      const unsubCmd = context.registerCommand({
        id: 'devpulse.toggleInspector',
        title: 'Toggle Element Inspector',
        description: 'Turns touch-to-inspect overlay on or off on the device.',
        handler: () => {
          const next = !bridge.getOverlayState().inspectMode;
          bridge.setInspectMode(next);
          return { inspectMode: next };
        },
      });

      return () => {
        unsubToggle();
        unsubRefresh();
        unsubHighlight();
        unsubStyle();
        unsubClearStyle();
        unsubCmd();
        detachContext();
      };
    },
  };
}
