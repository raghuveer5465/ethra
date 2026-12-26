import { session, WebContentsView, net } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLooseJSON } from 'bgutils-js/utils';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let queue = Promise.resolve();
function enqueue(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

const cleanUA = () => session.defaultSession.getUserAgent()
  .replace(/\s+(?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/[\d.]+/g, '');

let extractsCache = null;
async function getExtracts() {
  if (extractsCache && Date.now() - extractsCache.time < 10 * 60 * 1000) return extractsCache.data;

  const res = await net.fetch('https://www.youtube.com/', {
    headers: {
      'Accept-Language': 'en-US',
      'User-Agent': cleanUA(),
      Cookie: 'SOCS=CAI'
    }
  });
  const html = await res.text();

  const ytConfigStr = html.match(/ytcfg\.set\(({.+?})\);/s)?.[1];
  if (!ytConfigStr) throw new Error('Could not find ytcfg in the home page');
  const ytConfig = JSON.parse(ytConfigStr);

  const attestStr = html.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/)?.[1];
  if (!attestStr) throw new Error('Could not find the BotGuard challenge in the home page');
  const attestation = parseLooseJSON(attestStr);

  const context = JSON.parse(JSON.stringify(ytConfig.INNERTUBE_CONTEXT));
  delete context.clickTracking;

  extractsCache = { time: Date.now(), data: { ytConfig, attestation, context } };
  return extractsCache.data;
}

let theSession, bundle;
async function sharedInit() {
  theSession = session.fromPartition('potoken', { cache: false });
  theSession.setPermissionCheckHandler(() => false);
  theSession.setPermissionRequestHandler((wc, permission, cb) => cb(false));
  theSession.setUserAgent(cleanUA());

  theSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.google.com/js/*', 'https://www.youtube.com/youtubei/*'] },
    ({ requestHeaders, url }, cb) => {
      if (url.startsWith('https://www.youtube.com/youtubei/')) {
        requestHeaders.Referer = 'https://www.youtube.com/';
        requestHeaders.Origin = 'https://www.youtube.com';
        requestHeaders['Sec-Fetch-Site'] = 'same-origin';
        requestHeaders['Sec-Fetch-Mode'] = 'same-origin';
        requestHeaders['X-Youtube-Bootstrap-Logged-In'] = 'false';
      } else {
        requestHeaders['Sec-Fetch-Dest'] = 'script';
        requestHeaders['Sec-Fetch-Site'] = 'cross-site';
        requestHeaders['Accept-Language'] = '*';
      }
      cb({ requestHeaders });
    }
  );

  theSession.webRequest.onHeadersReceived({ urls: ['https://*/*'] }, ({ responseHeaders }, cb) => {
    cb({ responseHeaders: { ...responseHeaders, 'Access-Control-Allow-Origin': ['*'] } });
  });

  theSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'], types: ['cspReport', 'ping'] }, (d, cb) => cb({ cancel: true }));

  bundle = await readFile(path.join(__dirname, 'botguard', 'bundle.js'), 'utf-8');
}

async function mint(videoId) {
  if (!theSession) await sharedInit();
  const { ytConfig, attestation, context } = await getExtracts();

  const view = new WebContentsView({
    webPreferences: {
      backgroundThrottling: false,
      safeDialogs: true,
      sandbox: true,
      contextIsolation: true,
      v8CacheOptions: 'none',
      session: theSession,
      offscreen: true
    }
  });

  try {
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.setAudioMuted(true);
    view.setBounds({ x: 0, y: 0, width: 1920, height: 1080 });
    view.webContents.debugger.attach();

    await view.webContents.loadURL(
      'data:text/html,<!DOCTYPE html><html lang="en"><head><title></title></head><body></body></html>',
      { baseURLForDataURL: 'https://www.youtube.com/' }
    );

    await view.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false,
      screenWidth: 1920, screenHeight: 1080, positionX: 0, positionY: 0,
      screenOrientation: { type: 'landscapePrimary', angle: 0 }
    });

    const call = `BG.default(${JSON.stringify(videoId)}, ${JSON.stringify(context)}, ${JSON.stringify(attestation)}, ${JSON.stringify(ytConfig)})`;
    return await view.webContents.executeJavaScript(`${bundle}\n;${call}`);
  } finally {
    view.webContents.close({ waitForBeforeUnload: false });
    await theSession.clearData();
  }
}

export function generatePoToken(videoId) {
  return enqueue(() => mint(videoId));
}