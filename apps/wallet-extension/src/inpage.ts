// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Inpage `window.zekko` provider injected into allowlisted Zekko dApp origins.
 * Pure TypeScript message bridge — zero WASM, zero private keys.
 */

import type {
  ZekkoInjectedProvider,
  ZekkoProviderEvent,
  ZekkoRpcMethod,
} from '@zekko/provider';

const PROVIDER_FLAG = '__zekkoProvider' as const;
const REQUEST_TIMEOUT_MS = 125_000;

const ALLOWED_METHODS: ReadonlySet<string> = new Set<ZekkoRpcMethod>([
  'zekko_requestAccounts',
  'zekko_accounts',
  'zekko_chainId',
  'zekko_signEnvelope',
  'zekko_switchRpc',
]);

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface BridgeResponseMessage {
  __zekkoProvider?: unknown;
  direction?: unknown;
  type?: unknown;
  id?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
  event?: unknown;
  payload?: unknown;
}

class ZekkoBridgeError extends Error {
  readonly code: number;

  constructor(message: string, code: number) {
    super(message);
    this.name = 'ZekkoBridgeError';
    this.code = code;
  }
}

(() => {
  if (typeof window === 'undefined') return;
  if (window.zekko && window.zekko.isZekko === true) return;

  const pending = new Map<string, PendingRequest>();
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let seq = 0;

  function emit(event: ZekkoProviderEvent, ...args: unknown[]): void {
    const handlers = listeners.get(event);
    if (!handlers) return;
    for (const handler of Array.from(handlers)) {
      try {
        handler(...args);
      } catch {
        // Isolate listener errors from provider bus
      }
    }
  }

  function nextRequestId(): string {
    seq += 1;
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `zekko_${seq}_${crypto.randomUUID()}`;
    }
    return `zekko_${seq}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  window.addEventListener('message', (event: MessageEvent<BridgeResponseMessage>) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin || event.origin === 'null') return;

    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data[PROVIDER_FLAG] !== true || data.direction !== 'content-to-inpage') return;

    if (data.type === 'event') {
      const evtName = data.event;
      if (
        evtName === 'accountsChanged' ||
        evtName === 'chainChanged' ||
        evtName === 'disconnect'
      ) {
        emit(evtName, data.payload);
      }
      return;
    }

    if (typeof data.id !== 'string') return;
    const entry = pending.get(data.id);
    if (!entry) return;

    clearTimeout(entry.timer);
    pending.delete(data.id);

    if (data.error) {
      const code = typeof data.error.code === 'number' ? data.error.code : -32603;
      const msg =
        typeof data.error.message === 'string' ? data.error.message : 'Zekko provider error';
      entry.reject(new ZekkoBridgeError(msg, code));
    } else {
      entry.resolve(data.result);
    }
  });

  const provider: ZekkoInjectedProvider = {
    isZekko: true,
    version: '1.0.0',

    request<T = unknown>(args: {
      method: ZekkoRpcMethod;
      params?: unknown[] | Record<string, unknown>;
    }): Promise<T> {
      const targetOrigin = window.location.origin;
      if (!targetOrigin || targetOrigin === 'null') {
        return Promise.reject(new ZekkoBridgeError('Opaque origin is not permitted', 4100));
      }
      if (!args || typeof args.method !== 'string' || !ALLOWED_METHODS.has(args.method)) {
        return Promise.reject(
          new ZekkoBridgeError(`Unsupported Zekko RPC method: ${String(args?.method)}`, -32601)
        );
      }

      const id = nextRequestId();
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new ZekkoBridgeError('Zekko wallet request timed out', 4001));
        }, REQUEST_TIMEOUT_MS);

        pending.set(id, {
          resolve: resolve as (val: unknown) => void,
          reject,
          timer,
        });

        window.postMessage(
          {
            [PROVIDER_FLAG]: true,
            direction: 'inpage-to-content',
            id,
            method: args.method,
            params: args.params,
          },
          targetOrigin
        );
      });
    },

    on(event: ZekkoProviderEvent, handler: (...args: unknown[]) => void): void {
      if (typeof handler !== 'function') return;
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(handler);
    },

    removeListener(event: string, handler: (...args: unknown[]) => void): void {
      const set = listeners.get(event);
      if (!set) return;
      set.delete(handler);
    },
  };

  try {
    Object.defineProperty(window, 'zekko', {
      value: provider,
      writable: false,
      configurable: false,
      enumerable: true,
    });
  } catch {
    (window as { zekko?: ZekkoInjectedProvider }).zekko = provider;
  }

  window.dispatchEvent(new CustomEvent('zekko#initialized'));
})();
