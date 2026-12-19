// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * MV3 content script bridging allowlisted Zekko dApp pages (`window.zekko`)
 * to the extension service worker with strict origin and schema validation.
 */

import {
  PROVIDER_MESSAGE_FLAG,
  isAllowedDappOrigin,
  isInpageBridgeMessage,
  validateProviderRequest,
} from './lib/providerBridge';

function injectInpageProvider(): void {
  const root = document.head || document.documentElement;
  if (!root) return;

  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('inpage.js');
  script.async = false;
  script.onload = () => script.remove();
  script.onerror = () => script.remove();
  root.appendChild(script);
}

(() => {
  const pageOrigin = window.location.origin;
  if (!isAllowedDappOrigin(pageOrigin)) {
    return;
  }

  injectInpageProvider();

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (event.source !== window) return;
    if (event.origin !== pageOrigin || !isAllowedDappOrigin(event.origin)) return;
    if (!isInpageBridgeMessage(event.data)) return;

    const validation = validateProviderRequest(event.data);
    if (!validation.ok) {
      if (validation.id) {
        window.postMessage(
          {
            [PROVIDER_MESSAGE_FLAG]: true,
            direction: 'content-to-inpage',
            id: validation.id,
            error: { code: -32600, message: validation.error },
          },
          event.origin
        );
      }
      return;
    }

    const req = validation.request;
    chrome.runtime.sendMessage(
      {
        type: 'ZEKKO_PROVIDER_REQUEST',
        request: req,
      },
      (response: { result?: unknown; error?: { code: number; message: string } } | undefined) => {
        if (chrome.runtime.lastError) {
          window.postMessage(
            {
              [PROVIDER_MESSAGE_FLAG]: true,
              direction: 'content-to-inpage',
              id: req.id,
              error: {
                code: -32603,
                message: chrome.runtime.lastError.message ?? 'Extension communication failed',
              },
            },
            event.origin
          );
          return;
        }

        window.postMessage(
          {
            [PROVIDER_MESSAGE_FLAG]: true,
            direction: 'content-to-inpage',
            id: req.id,
            ...(response?.error
              ? { error: response.error }
              : { result: response?.result }),
          },
          event.origin
        );
      }
    );
  });

  chrome.runtime.onMessage.addListener((message: unknown) => {
    if (!message || typeof message !== 'object') return false;
    const msg = message as { type?: unknown; event?: unknown; payload?: unknown };
    if (msg.type !== 'ZEKKO_PROVIDER_EVENT') return false;

    window.postMessage(
      {
        [PROVIDER_MESSAGE_FLAG]: true,
        direction: 'content-to-inpage',
        type: 'event',
        event: msg.event,
        payload: msg.payload,
      },
      pageOrigin
    );
    return false;
  });
})();
