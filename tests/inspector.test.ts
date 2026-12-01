import { describe, expect, it } from 'vitest';
import {
  buildInspectorTree,
  flattenStyle,
  hitTestNodeBounds,
  type FiberLike,
} from '../src/plugins/inspector/fiber';

describe('inspector fiber utilities', () => {
  it('flattens nested React Native style arrays', () => {
    const flat = flattenStyle([
      { padding: 8, backgroundColor: '#000' },
      false,
      [{ backgroundColor: '#fff', borderRadius: 12 }],
    ]);

    expect(flat).toEqual({
      padding: 8,
      backgroundColor: '#fff',
      borderRadius: 12,
    });
  });

  it('builds an inspector tree and applies style overrides', () => {
    const childHost: FiberLike = {
      type: 'Text',
      memoizedProps: { style: { fontSize: 14 }, testID: 'title' },
    };
    const rootComponent: FiberLike = {
      type: function HomeScreen() {},
      memoizedProps: { routeName: 'Home' },
      _debugSource: { fileName: 'src/HomeScreen.tsx', lineNumber: 12 },
      child: childHost,
    };

    const overrides = new Map<string, Record<string, unknown>>([
      ['r.0.0', { color: '#38bdf8' }],
    ]);

    const result = buildInspectorTree(rootComponent, overrides);
    expect(result.nodeCount).toBe(2);
    expect(result.tree?.name).toBe('HomeScreen');
    expect(result.tree?.source?.fileName).toBe('src/HomeScreen.tsx');
    expect(result.tree?.children[0]?.name).toBe('Text');
    expect(result.tree?.children[0]?.style).toEqual({
      fontSize: 14,
      color: '#38bdf8',
    });
  });

  it('hit-tests the smallest containing element at tap coordinates', () => {
    const outer = {
      node: { id: 'outer', name: 'View', kind: 'host' as const, props: {}, children: [] },
      bounds: { x: 0, y: 0, width: 300, height: 600 },
      depth: 2,
    };
    const innerButton = {
      node: { id: 'inner', name: 'Pressable', kind: 'host' as const, props: {}, children: [] },
      bounds: { x: 40, y: 100, width: 120, height: 44 },
      depth: 4,
    };

    const hit = hitTestNodeBounds([outer, innerButton], 80, 120);
    expect(hit?.node.id).toBe('inner');

    const miss = hitTestNodeBounds([outer, innerButton], 500, 500);
    expect(miss).toBeNull();
  });
});
