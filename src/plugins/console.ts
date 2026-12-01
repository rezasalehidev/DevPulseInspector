import type { ErrorPayload, LogLevel, LogPayload } from '../core/protocol';
import { safeJsonStringify, safeSerialize } from '../core/serialize';
import type { DevPulsePlugin } from '../core/types';

export interface ConsolePluginOptions {
  levels?: LogLevel[];
  captureUnhandledErrors?: boolean;
}

const DEFAULT_CONSOLE_LEVELS: LogLevel[] = ['debug', 'log', 'info', 'warn', 'error'];

interface ErrorUtilsShape {
  getGlobalHandler?: () => ((error: Error, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void;
}

function formatArgs(args: unknown[]): string {
  return args
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item instanceof Error) return `${item.name}: ${item.message}`;
      return safeJsonStringify(item);
    })
    .join(' ');
}

export function consolePlugin(options?: ConsolePluginOptions): DevPulsePlugin {
  const levels = options?.levels ?? DEFAULT_CONSOLE_LEVELS;
  const captureErrors = options?.captureUnhandledErrors ?? true;

  return {
    name: 'console',
    setup(context) {
      const originals = new Map<LogLevel, (...args: unknown[]) => void>();
      const consoleObj = globalThis.console as unknown as Record<
        LogLevel,
        (...args: unknown[]) => void
      >;

      for (const level of levels) {
        const original = consoleObj[level];
        if (typeof original !== 'function') continue;
        originals.set(level, original.bind(consoleObj));

        consoleObj[level] = (...args: unknown[]) => {
          originals.get(level)?.(...args);
          const payload: LogPayload = {
            level,
            message: formatArgs(args),
            args: args.map((item) => safeSerialize(item)),
          };
          context.send('log', payload);
        };
      }

      let restoreErrorHandler: (() => void) | undefined;
      if (captureErrors) {
        const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsShape }).ErrorUtils;
        if (errorUtils?.getGlobalHandler && errorUtils?.setGlobalHandler) {
          const previousHandler = errorUtils.getGlobalHandler();
          errorUtils.setGlobalHandler((error: Error, isFatal?: boolean) => {
            const payload: ErrorPayload = {
              name: error?.name ?? 'Error',
              message: error?.message ?? String(error),
              stack: error?.stack,
              isFatal: Boolean(isFatal),
            };
            context.send('error', payload);
            previousHandler?.(error, isFatal);
          });
          restoreErrorHandler = () => {
            if (previousHandler) {
              errorUtils.setGlobalHandler?.(previousHandler);
            }
          };
        }
      }

      return () => {
        for (const [level, original] of originals.entries()) {
          consoleObj[level] = original;
        }
        restoreErrorHandler?.();
      };
    },
  };
}
