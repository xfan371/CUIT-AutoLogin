'use strict';

// Keep saved credentials out of content-script storage APIs. Only the
// recognized campus portal receives them when a login page is open.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

let writes = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!['campus-config', 'campus-step'].includes(message?.type)) return;
  let allowed = false;
  try {
    const url = new URL(sender.url);
    allowed = url.hostname === '10.254.241.66' &&
      ['http:', 'https:'].includes(url.protocol) &&
      url.pathname.startsWith('/portal/');
  } catch {}
  if (!allowed) {
    sendResponse({});
    return;
  }
  if (message.type === 'campus-step') {
    const step = message.step;
    if (typeof step !== 'string' || !/^[\u4e00-\u9fff，]{1,40}$/.test(step)) return;
    const entry = { time: Date.now(), step };
    writes = writes.then(async () => {
      const { history = [] } = await chrome.storage.local.get('history');
      await chrome.storage.local.set({ history: [...history.slice(-19), entry] });
    }).then(() => sendResponse(true)).catch(() => sendResponse(false));
    return true;
  }
  chrome.storage.local.get(['username', 'password', 'carrier', 'enabled', 'autoAgree'])
    .then((settings) => sendResponse(settings))
    .catch(() => sendResponse({}));
  return true;
});
