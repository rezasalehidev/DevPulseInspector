import type { BoxBounds, InspectorNode } from '../../core/protocol';
import { safeSerialize } from '../../core/serialize';

export const MAX_INSPECTOR_DEPTH = 40;
export const MAX_INSPECTOR_NODES = 600;

export interface MeasureableStateNode {
  measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
  setNativeProps?: (props: Record<string, unknown>) => void;
}

export interface FiberLike {
  type?: unknown;
  elementType?: unknown;
  key?: string | null;
  memoizedProps?: Record<string, unknown> | null;
  child?: FiberLike | null;
  sibling?: FiberLike | null;
  stateNode?: MeasureableStateNode | unknown;
  _debugSource?: {
    fileName?: string;
    lineNumber?: number;
    columnNumber?: number;
  };
}

export interface TreeBuildResult {
  tree: InspectorNode | null;
  nodeCount: number;
  fiberMap: Map<string, FiberLike>;
  nodeMap: Map<string, InspectorNode>;
}

const IGNORED_COMPONENT_NAMES = new Set([
  'DevPulseInspectorRoot',
  'DevPulseHighlightOverlay',
]);

export function flattenStyle(rawStyle: unknown): Record<string, unknown> | undefined {
  if (!rawStyle || typeof rawStyle === 'boolean' || typeof rawStyle === 'number') {
    return undefined;
  }

  if (Array.isArray(rawStyle)) {
    const merged: Record<string, unknown> = {};
    let hasKeys = false;
    for (const item of rawStyle) {
      const flat = flattenStyle(item);
      if (flat) {
        Object.assign(merged, flat);
        hasKeys = true;
      }
    }
    return hasKeys ? merged : undefined;
  }

  if (typeof rawStyle === 'object') {
    const clean = safeSerialize(rawStyle, { maxDepth: 3 }) as Record<string, unknown>;
    return Object.keys(clean).length > 0 ? clean : undefined;
  }

  return undefined;
}

export function resolveFiberName(fiber: FiberLike): {
  name: string;
  kind: InspectorNode['kind'];
} {
  const fiberType = fiber.type ?? fiber.elementType;
  if (typeof fiberType === 'string') {
    return { name: fiberType, kind: 'host' };
  }
  if (typeof fiberType === 'function') {
    const fn = fiberType as { displayName?: string; name?: string };
    return { name: fn.displayName || fn.name || 'AnonymousComponent', kind: 'component' };
  }
  if (typeof fiberType === 'object' && fiberType !== null) {
    const obj = fiberType as {
      displayName?: string;
      render?: { displayName?: string; name?: string };
      type?: { displayName?: string; name?: string };
    };
    const name =
      obj.displayName ||
      obj.render?.displayName ||
      obj.render?.name ||
      obj.type?.displayName ||
      obj.type?.name ||
      'MemoOrForwardRef';
    return { name, kind: 'component' };
  }
  return { name: 'TextNode', kind: 'text' };
}

function sanitizeProps(props: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!props || typeof props !== 'object') {
    return {};
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children' || key === 'style') continue;
    result[key] = safeSerialize(value, { maxDepth: 3, maxStringLength: 512 });
  }
  return result;
}

export function findHostFiber(fiber: FiberLike | null | undefined): FiberLike | null {
  let current: FiberLike | null | undefined = fiber;
  let steps = 0;
  while (current && steps < MAX_INSPECTOR_DEPTH) {
    if (typeof current.type === 'string' && current.stateNode) {
      return current;
    }
    current = current.child;
    steps += 1;
  }
  return null;
}

export function measureFiberBounds(fiber: FiberLike): Promise<BoxBounds | undefined> {
  const host = typeof fiber.type === 'string' ? fiber : findHostFiber(fiber);
  const stateNode = host?.stateNode as MeasureableStateNode | undefined;
  if (!stateNode || typeof stateNode.measureInWindow !== 'function') {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve) => {
    try {
      stateNode.measureInWindow?.((x, y, width, height) => {
        if (width <= 0 && height <= 0) {
          resolve(undefined);
          return;
        }
        resolve({
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height),
        });
      });
    } catch {
      resolve(undefined);
    }
  });
}

export function applyLiveStylePatch(
  fiber: FiberLike,
  stylePatch: Record<string, unknown>,
): boolean {
  const host = typeof fiber.type === 'string' ? fiber : findHostFiber(fiber);
  const stateNode = host?.stateNode as MeasureableStateNode | undefined;
  if (!stateNode || typeof stateNode.setNativeProps !== 'function') {
    return false;
  }
  try {
    stateNode.setNativeProps({ style: stylePatch });
    return true;
  } catch {
    return false;
  }
}

export function buildInspectorTree(
  rootFiber: FiberLike | null | undefined,
  styleOverrides: ReadonlyMap<string, Record<string, unknown>> = new Map(),
): TreeBuildResult {
  const fiberMap = new Map<string, FiberLike>();
  const nodeMap = new Map<string, InspectorNode>();
  let nodeCount = 0;

  const visit = (fiber: FiberLike | null | undefined, path: string, depth: number): InspectorNode[] => {
    const collected: InspectorNode[] = [];
    let siblingIndex = 0;
    let cursor = fiber;

    while (cursor && depth <= MAX_INSPECTOR_DEPTH && nodeCount < MAX_INSPECTOR_NODES) {
      const { name, kind } = resolveFiberName(cursor);
      const nodeId = `${path}.${siblingIndex}`;

      if (IGNORED_COMPONENT_NAMES.has(name)) {
        const childResults = visit(cursor.child, `${nodeId}.c`, depth + 1);
        collected.push(...childResults);
        cursor = cursor.sibling;
        siblingIndex += 1;
        continue;
      }

      const shouldInclude =
        kind !== 'text' ||
        (typeof cursor.memoizedProps === 'string' && String(cursor.memoizedProps).trim().length > 0);

      if (!shouldInclude) {
        cursor = cursor.sibling;
        siblingIndex += 1;
        continue;
      }

      nodeCount += 1;
      const baseStyle = flattenStyle(cursor.memoizedProps?.style);
      const override = styleOverrides.get(nodeId);
      const mergedStyle =
        baseStyle || override ? { ...(baseStyle ?? {}), ...(override ?? {}) } : undefined;

      const children = visit(cursor.child, nodeId, depth + 1);

      const node: InspectorNode = {
        id: nodeId,
        name,
        kind,
        key: cursor.key ?? undefined,
        props: sanitizeProps(cursor.memoizedProps),
        style: mergedStyle,
        source: cursor._debugSource?.fileName
          ? {
              fileName: cursor._debugSource.fileName,
              lineNumber: cursor._debugSource.lineNumber,
              columnNumber: cursor._debugSource.columnNumber,
            }
          : undefined,
        children,
      };

      fiberMap.set(nodeId, cursor);
      nodeMap.set(nodeId, node);
      collected.push(node);

      cursor = cursor.sibling;
      siblingIndex += 1;
    }

    return collected;
  };

  if (!rootFiber) {
    return { tree: null, nodeCount: 0, fiberMap, nodeMap };
  }

  const roots = visit(rootFiber, 'r', 0);
  const tree =
    roots.length === 1
      ? roots[0]!
      : {
          id: 'root',
          name: 'AppRoot',
          kind: 'component' as const,
          props: {},
          children: roots,
        };

  return { tree, nodeCount, fiberMap, nodeMap };
}

export interface MeasuredNodeCandidate {
  node: InspectorNode;
  bounds: BoxBounds;
  depth: number;
}

export function hitTestNodeBounds(
  candidates: readonly MeasuredNodeCandidate[],
  tapX: number,
  tapY: number,
): MeasuredNodeCandidate | null {
  let best: MeasuredNodeCandidate | null = null;
  let bestArea = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const { x, y, width, height } = candidate.bounds;
    const withinX = tapX >= x && tapX <= x + width;
    const withinY = tapY >= y && tapY <= y + height;
    if (!withinX || !withinY) continue;

    const area = width * height;
    if (
      area < bestArea ||
      (area === bestArea && best !== null && candidate.depth > best.depth)
    ) {
      best = candidate;
      bestArea = area;
    }
  }

  return best;
}
