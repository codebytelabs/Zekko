/**
 * Zekko Wallet Extension — background service worker
 * Minimal background script for extension lifecycle management.
 */

chrome.runtime.onInstalled.addListener(() => {
  console.log('Zekko Wallet extension installed');
});

chrome.action.onClicked.addListener(() => {
  // Action click opens popup automatically via manifest
});
