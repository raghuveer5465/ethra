import { SabrStreamingAdapter, SabrUmpProcessor } from 'googlevideo/sabr-streaming-adapter';
import { createSegmentCacheKeyFromMetadata, getUniqueFormatId } from 'googlevideo/utils';

const getShaka = () => globalThis.shaka;

function isGoogleVideoURL(url) {
  if (url.startsWith('sabr://')) return true;
  const [urlPart, queryPart = ''] = url.split('?');
  if (urlPart.endsWith('/videoplayback')) {
    const params = new URLSearchParams(queryPart);
    return params.get('source') === 'youtube' || params.has('sabr') || params.has('lsig') || params.has('expire');
  }
  if (urlPart.includes('/videoplayback/')) {
    const parts = urlPart.split('/');
    return ['videoplayback', 'sabr', 'lsig', 'expire'].some((p) => parts.includes(p));
  }
  return false;
}

function headersToObject(headers) {
  const out = {};
  headers.forEach((value, key) => { out[key.trim()] = value; });
  return out;
}

function createRecoverableError(message, info) {
  const shaka = getShaka();
  return new shaka.util.Error(
    shaka.util.Error.Severity.RECOVERABLE,
    shaka.util.Error.Category.NETWORK,
    shaka.util.Error.Code.HTTP_ERROR,
    message,
    { info }
  );
}

function makeResponse(headers, data, status, uri, responseURL, request, requestType) {
  const shaka = getShaka();
  if (status >= 200 && status <= 299 && status !== 202) {
    return {
      uri: responseURL || uri,
      originalUri: uri,
      data,
      status,
      headers,
      originalRequest: request,
      fromCache: !!headers['x-shaka-from-cache']
    };
  }
  let responseText = null;
  try { responseText = shaka.util.StringUtils.fromBytesAutoDetect(data); } catch (e) { /* body is not text */ }
  const severity = (status === 401 || status === 403)
    ? shaka.util.Error.Severity.CRITICAL
    : shaka.util.Error.Severity.RECOVERABLE;
  throw new shaka.util.Error(
    severity,
    shaka.util.Error.Category.NETWORK,
    shaka.util.Error.Code.BAD_HTTP_STATUS,
    uri, status, responseText, headers, requestType, responseURL || uri
  );
}

class ShakaPlayerAdapter {
  constructor() {
    this.player = null;
    this.requestMetadataManager = null;
    this.cacheManager = null;
    this.controllers = new Set();
    this.requestFilter = null;
    this.responseFilter = null;
  }

  initialize(player, requestMetadataManager, cacheManager) {
    const shaka = getShaka();
    this.player = player;
    this.requestMetadataManager = requestMetadataManager;
    this.cacheManager = cacheManager;
    const NE = shaka.net.NetworkingEngine;
    for (const scheme of ['http', 'https', 'sabr']) {
      NE.registerScheme(scheme, this.parseRequest.bind(this), NE.PluginPriority.PREFERRED, true);
    }
  }

  parseRequest(uri, request, requestType, progressUpdated, headersReceived, config) {
    const shaka = getShaka();
    const headers = new Headers();
    for (const key of Object.keys(request.headers || {})) {
      headers.append(key, request.headers[key]);
    }
    const controller = new AbortController();
    this.controllers.add(controller);
    const init = {
      body: request.body || undefined,
      headers,
      method: request.method,
      signal: controller.signal,
      credentials: request.allowCrossSiteCredentials ? 'include' : undefined
    };
    const abortStatus = { canceled: false, timedOut: false };
    const minBytes = config?.minBytesForProgressEvents || 0;
    const pending = this.executeRequest(
      uri, request, requestType, init, controller, abortStatus, progressUpdated, headersReceived, minBytes
    ).finally(() => this.controllers.delete(controller));
    const operation = new shaka.util.AbortableOperation(pending, () => {
      abortStatus.canceled = true;
      controller.abort();
      return Promise.resolve();
    });
    const timeoutMs = request.retryParameters?.timeout;
    if (timeoutMs) {
      const timer = new shaka.util.Timer(() => {
        abortStatus.timedOut = true;
        controller.abort();
      });
      timer.tickAfter(timeoutMs / 1000);
      operation.finally(() => timer.stop());
    }
    return operation;
  }

  async handleCachedRequest(meta, uri, request, progressUpdated, headersReceived, requestType) {
    if (!meta.byteRange || !this.cacheManager) return null;
    const key = createSegmentCacheKeyFromMetadata(meta);
    let buf = (meta.isInit ? this.cacheManager.getInitSegment(key) : this.cacheManager.getSegment(key))?.buffer;
    if (!buf) return null;
    if (meta.isInit) buf = buf.slice(meta.byteRange.start, meta.byteRange.end + 1);
    const headers = {
      'content-type': meta.format?.mimeType?.split(';')[0] || '',
      'content-length': String(buf.byteLength),
      'x-shaka-from-cache': 'true'
    };
    headersReceived(headers);
    progressUpdated(0, buf.byteLength, 0);
    return makeResponse(headers, buf, 200, uri, uri, request, requestType);
  }

  async handleUmpResponse(response, meta, uri, request, requestType, progressUpdated, abortController, minBytes) {
    let lastTime = Date.now();
    const ump = new SabrUmpProcessor(meta, this.cacheManager);

    const checkResultIntegrity = (result) => {
      if (!result.data && ((!!meta.error || meta.streamInfo?.streamProtectionStatus?.status === 3) && !meta.streamInfo?.sabrContextUpdate)) {
        console.warn('SABR error:', meta.error?.sabrError?.type, 'code:', meta.error?.sabrError?.code,
                     'itag', meta.format?.itag, 'init?', meta.isInit, 'range', JSON.stringify(meta.byteRange));
        throw createRecoverableError('Server streaming error', meta);
      }
    };
    const shouldReturnEmpty = () =>
      meta.isSABR && (meta.streamInfo?.redirect || meta.streamInfo?.sabrContextUpdate);
    const buildOk = (data) => makeResponse(
      headersToObject(response.headers),
      data || new ArrayBuffer(0),
      response.status,
      uri,
      response.url,
      request,
      requestType
    );

    try {
      if (!response.body) {
        const buf = await response.arrayBuffer();
        progressUpdated(Date.now() - lastTime, buf.byteLength, 0);
        const result = await ump.processChunk(new Uint8Array(buf));
        if (result) {
          checkResultIntegrity(result);
          return buildOk(result.data);
        }
        if (shouldReturnEmpty()) return buildOk(undefined);
        throw createRecoverableError('Empty UMP response', meta);
      }

      const reader = response.body.getReader();
      let loaded = 0;
      let lastLoaded = 0;
      let contentLength;

      while (!abortController.signal.aborted) {
        let readObj;
        try { readObj = await reader.read(); } catch (e) { break; }
        const { value, done } = readObj;
        if (done) {
          if (shouldReturnEmpty()) return buildOk(undefined);
          throw createRecoverableError('Empty UMP response with no redirect', meta);
        }
        const result = await ump.processChunk(value);
        const segInfo = ump.getSegmentInfo();
        if (segInfo) {
          if (!contentLength) contentLength = segInfo.mediaHeader.segmentLengthBytes;
          loaded += segInfo.lastChunkSize || 0;
          segInfo.lastChunkSize = 0;
        }
        const now = Date.now();
        const chunkSize = loaded - lastLoaded;
        if ((now - lastTime > 100 && chunkSize >= minBytes) || result) {
          if (result) checkResultIntegrity(result);
          if (contentLength) {
            const remaining = result ? 0 : parseInt(contentLength, 10) - loaded;
            try { progressUpdated(now - lastTime, chunkSize, remaining); } catch (e) { console.log("Progess is Optional"); }
            lastLoaded = loaded;
            lastTime = now;
          }
        }
        if (result) {
          abortController.abort();
          return buildOk(result.data);
        }
      }
      throw createRecoverableError('UMP stream aborted without segment result', meta);
    } finally {
      ump.dispose();
    }
  }

  async executeRequest(uri, request, requestType, init, abortController, abortStatus, progressUpdated, headersReceived, minBytes) {
    const shaka = getShaka();
    try {
      const meta = this.requestMetadataManager?.getRequestMetadata(uri);
      if (meta) {
        const cached = await this.handleCachedRequest(meta, uri, request, progressUpdated, headersReceived, requestType);
        if (cached) return cached;
      }
      const response = await fetch(uri, init);
      headersReceived(headersToObject(response.headers));
      if (meta && init.method !== 'HEAD' && response.headers.get('content-type') === 'application/vnd.yt-ump') {
        return await this.handleUmpResponse(response, meta, uri, request, requestType, progressUpdated, abortController, minBytes);
      }
      const lastTime = Date.now();
      const buf = await response.arrayBuffer();
      progressUpdated(Date.now() - lastTime, buf.byteLength, 0);
      return makeResponse(headersToObject(response.headers), buf, response.status, uri, response.url, request, requestType);
    } catch (error) {
      if (error instanceof shaka.util.Error) throw error;
      if (abortStatus.canceled) {
        throw new shaka.util.Error(shaka.util.Error.Severity.RECOVERABLE, shaka.util.Error.Category.NETWORK, shaka.util.Error.Code.OPERATION_ABORTED, uri, requestType);
      }
      if (abortStatus.timedOut) {
        throw new shaka.util.Error(shaka.util.Error.Severity.RECOVERABLE, shaka.util.Error.Category.NETWORK, shaka.util.Error.Code.TIMEOUT, uri, requestType);
      }
      throw new shaka.util.Error(shaka.util.Error.Severity.RECOVERABLE, shaka.util.Error.Category.NETWORK, shaka.util.Error.Code.HTTP_ERROR, uri, error, requestType);
    }
  }

  getPlayerTime() {
    return this.player?.getMediaElement()?.currentTime || 0;
  }

  getPlaybackRate() {
    return this.player?.getPlaybackRate() || 1;
  }

  getBandwidthEstimate() {
    return this.player?.getStats().estimatedBandwidth || 0;
  }

  getActiveTrackFormats(activeFormat, sabrFormats) {
    if (!this.player) return { videoFormat: undefined, audioFormat: undefined };
    const variants = this.player.getVariantTracks();
    const id = getUniqueFormatId(activeFormat);
    const active = variants.find((t) => t.active);
    const matched = variants.find((t) => t.active && id === (activeFormat.width ? t.originalVideoId : t.originalAudioId))
      || variants.find((t) => id === (activeFormat.width ? t.originalVideoId : t.originalAudioId));
    const map = new Map(sabrFormats.map((f) => [getUniqueFormatId(f), f]));
    const videoId = active?.originalVideoId || matched?.originalVideoId;
    const audioId = active?.originalAudioId || matched?.originalAudioId;
    return {
      videoFormat: activeFormat.width ? activeFormat : (videoId ? map.get(videoId) : undefined),
      audioFormat: !activeFormat.width ? activeFormat : (audioId ? map.get(audioId) : undefined)
    };
  }

  registerRequestInterceptor(interceptor) {
    const shaka = getShaka();
    const ne = this.player?.getNetworkingEngine();
    if (!ne) return;
    this.requestFilter = async (type, request, context) => {
      if (type !== shaka.net.NetworkingEngine.RequestType.SEGMENT || !isGoogleVideoURL(request.uris[0])) return;
      const modified = await interceptor({
        headers: request.headers,
        url: request.uris[0],
        method: request.method,
        segment: {
          getStartTime: () => context?.segment?.getStartTime() ?? null,
          isInit: () => !context?.segment
        },
        body: request.body
      });
      if (modified) {
        if (modified.url) request.uris = [modified.url];
        if (modified.method) request.method = modified.method;
        if (modified.headers) request.headers = modified.headers;
        if (modified.body !== undefined) request.body = modified.body;
      }
    };
    ne.registerRequestFilter(this.requestFilter);
  }

  registerResponseInterceptor(interceptor) {
    const shaka = getShaka();
    const ne = this.player?.getNetworkingEngine();
    if (!ne) return;
    this.responseFilter = async (type, response, context) => {
      if (type !== shaka.net.NetworkingEngine.RequestType.SEGMENT || !isGoogleVideoURL(response.uri)) return;
      const modified = await interceptor({
        url: response.originalRequest.uris[0],
        method: response.originalRequest.method,
        headers: response.headers,
        data: response.data,
        makeRequest: async (url, headers) => {
          const retryParams = this.player.getConfiguration().streaming.retryParameters;
          const redirectReq = shaka.net.NetworkingEngine.makeRequest([url], retryParams);
          Object.assign(redirectReq.headers, headers);
          const op = ne.request(type, redirectReq, context);
          const res = await op.promise;
          return {
            url: res.uri,
            method: res.originalRequest.method,
            headers: res.headers,
            data: res.data
          };
        }
      });
      if (modified) {
        if (modified.data !== undefined) response.data = modified.data;
        if (modified.headers) Object.assign(response.headers, modified.headers);
      }
    };
    ne.registerResponseFilter(this.responseFilter);
  }

  dispose() {
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
    const shaka = getShaka();
    if (this.player) {
      const ne = this.player.getNetworkingEngine();
      if (ne) {
        if (this.requestFilter) ne.unregisterRequestFilter(this.requestFilter);
        if (this.responseFilter) ne.unregisterResponseFilter(this.responseFilter);
      }
      this.player = null;
    }
    if (shaka?.net?.NetworkingEngine) {
      shaka.net.NetworkingEngine.unregisterScheme('sabr');
    }
  }
}

export function createSabrAdapter(clientInfo) {
  const adapter = new SabrStreamingAdapter({
    playerAdapter: new ShakaPlayerAdapter(),
    clientInfo
  });

  const original = adapter.createVideoPlaybackAbrRequest.bind(adapter);
    adapter.createVideoPlaybackAbrRequest = async (...args) => {
    const r = await original(...args);
    const req = args[0];
    const ids = (arr) => (arr || []).map((x) => x?.formatId?.itag ?? x?.itag ?? '?').join(',');
    const ranges = (r.bufferedRanges || [])
      .map((b) => `${b.formatId?.itag}[${b.startSegmentIndex}-${b.endSegmentIndex}]`)
      .join(' ');
    console.log('SABR req',
      'rn', new URL(req.url).searchParams.get('rn'),
      'init?', req.segment.isInit(),
      'time', r.clientAbrState.playerTimeMs,
      'track', r.clientAbrState.enabledTrackTypesBitfield,
      'v', r.selectedVideoFormatIds[0]?.itag,
      'a', r.selectedAudioFormatIds[0]?.itag,
      'initFmts', ids(r.initializationFormatIds),
      'buffered', ranges || 'none',
      'ctx', r.streamerContext?.sabrContexts?.length,
      'cookie', !!r.streamerContext?.playbackCookie);
    return r;
  };

  return adapter;
}