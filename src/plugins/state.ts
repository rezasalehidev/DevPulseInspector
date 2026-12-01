import type { DevPulseApi } from '../core/types';

export interface SubscribableStore<TState> {
  getState(): TState;
  subscribe(listener: (state: TState, prevState?: TState) => void): () => void;
}

export function trackStore<TState>(
  client: DevPulseApi,
  storeName: string,
  store: SubscribableStore<TState>,
): () => void {
  client.sendState(storeName, store.getState(), '@@INIT');
  return store.subscribe((nextState) => {
    client.sendState(storeName, nextState, 'update');
  });
}

export function createReduxDevPulseMiddleware(client: DevPulseApi, storeName = 'redux') {
  return (storeApi: { getState: () => unknown }) =>
    (next: (action: unknown) => unknown) =>
    (action: unknown) => {
      const result = next(action);
      const actionType =
        typeof action === 'object' && action !== null && 'type' in action
          ? String((action as { type: unknown }).type)
          : 'dispatch';
      client.sendState(storeName, storeApi.getState(), actionType);
      return result;
    };
}
