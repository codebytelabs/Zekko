// SPDX-License-Identifier: MIT OR Apache-2.0
/** Zekko Wallet service worker (MV3). Idle alarm complements popup auto-lock. */

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('zekko-idle-hint', { periodInMinutes: 5 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'zekko-idle-hint') {
    // Popup owns seed scrubbing; SW only keeps the worker warm / future hooks.
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'PING') {
    sendResponse({ type: 'PONG' });
  }
  return false;
});
