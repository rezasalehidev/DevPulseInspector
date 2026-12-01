import type { BenchmarkHandle, DevPulseApi } from './core/types';

const noopBenchmark: BenchmarkHandle = {
  step: () => undefined,
  stop: () => undefined,
};

const noopReturn = () => undefined;

export function createNoopDevPulseClient(): DevPulseApi {
  const client: DevPulseApi = {
    connect: () => client,
    disconnect: () => undefined,
    use: () => client,
    isConnected: () => false,
    log: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    sendState: () => undefined,
    sendCustom: () => undefined,
    benchmark: () => noopBenchmark,
    registerCommand: () => noopReturn,
  };
  return client;
}

export const devPulse = createNoopDevPulseClient();
export default devPulse;
