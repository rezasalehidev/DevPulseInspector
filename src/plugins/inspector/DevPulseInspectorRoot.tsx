import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { inspectorBridge, type InspectorBridge, type InspectorOverlayState } from './bridge';
import type { FiberLike } from './fiber';

export interface DevPulseInspectorRootProps {
  children: React.ReactNode;
  bridge?: InspectorBridge;
  enabled?: boolean;
}

function extractFiberFromHostRef(instance: unknown): FiberLike | null {
  if (!instance || typeof instance !== 'object') {
    return null;
  }
  const record = instance as Record<string, unknown>;
  if (record._reactInternals && typeof record._reactInternals === 'object') {
    return (record._reactInternals as FiberLike).child ?? null;
  }
  if (record._internalFiberInstanceHandleDEV && typeof record._internalFiberInstanceHandleDEV === 'object') {
    return (record._internalFiberInstanceHandleDEV as FiberLike).child ?? null;
  }
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactFiber$')) {
      const fiber = record[key] as FiberLike | undefined;
      return fiber?.child ?? null;
    }
  }
  return null;
}

function isDevEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') {
    return override;
  }
  const devFlag = (globalThis as { __DEV__?: boolean }).__DEV__;
  return typeof devFlag === 'boolean' ? devFlag : true;
}

export function DevPulseInspectorRoot({
  children,
  bridge = inspectorBridge,
  enabled,
}: DevPulseInspectorRootProps): React.ReactElement {
  const active = isDevEnabled(enabled);
  const containerRef = useRef<View | null>(null);
  const [overlay, setOverlay] = useState<InspectorOverlayState>(() => bridge.getOverlayState());

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const unsubState = bridge.subscribe(setOverlay);
    const unsubRoot = bridge.registerRoot(() => extractFiberFromHostRef(containerRef.current));
    return () => {
      unsubRoot();
      unsubState();
    };
  }, [active, bridge]);

  if (!active) {
    return <>{children}</>;
  }

  return (
    <View style={styles.root}>
      <View ref={containerRef} collapsable={false} style={styles.content}>
        {children}
      </View>

      {overlay.highlightBounds ? (
        <View
          pointerEvents="none"
          style={[
            styles.highlightBox,
            {
              left: overlay.highlightBounds.x,
              top: overlay.highlightBounds.y,
              width: overlay.highlightBounds.width,
              height: overlay.highlightBounds.height,
            },
          ]}
        >
          {overlay.highlightLabel ? (
            <View style={styles.highlightBadge}>
              <Text style={styles.highlightBadgeText} numberOfLines={1}>
                {overlay.highlightLabel}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {overlay.inspectMode ? (
        <View
          style={styles.touchInterceptor}
          onStartShouldSetResponder={() => true}
          onResponderRelease={(event) => {
            const { pageX, pageY } = event.nativeEvent;
            void bridge.inspectAtPoint(pageX, pageY);
          }}
        >
          <View style={styles.bannerRow}>
            <View style={styles.bannerPill}>
              <Text style={styles.bannerText}>DevPulse Inspect • Tap any element</Text>
              <Pressable
                onPress={() => bridge.setInspectMode(false)}
                style={styles.exitButton}
              >
                <Text style={styles.exitButtonText}>Done</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  touchInterceptor: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(14, 165, 233, 0.05)',
    zIndex: 99998,
  },
  highlightBox: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#38bdf8',
    backgroundColor: 'rgba(56, 189, 248, 0.18)',
    zIndex: 99999,
  },
  highlightBadge: {
    position: 'absolute',
    top: -22,
    left: -2,
    backgroundColor: '#0284c7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    maxWidth: 260,
  },
  highlightBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
  },
  bannerRow: {
    position: 'absolute',
    top: 48,
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  bannerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderColor: '#38bdf8',
    borderWidth: 1,
    borderRadius: 999,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 10,
  },
  bannerText: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: '600',
  },
  exitButton: {
    backgroundColor: '#38bdf8',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  exitButtonText: {
    color: '#0f172a',
    fontSize: 12,
    fontWeight: '700',
  },
});
