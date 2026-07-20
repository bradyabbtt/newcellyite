const ORS_HOST = 'api.openrouteservice.org';
const ALLOWED_PATH_PREFIXES = ['/geocode/', '/v2/', '/elevation/'];

// Personal deployment fallback. A Vercel ORS_API_KEY environment variable,
// when present, replaces this value without requiring frontend changes.
const BUNDLED_ORS_API_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImY5YzZmZjJkNmYxNDQ1ODhhMmFkMjA3MTZjOTg5NGYxIiwiaCI6Im11cm11cjY0In0=';

function normalizeKey(value) {
  let key = String(value || '').trim();
  if (/^ORS_API_KEY\s*=/i.test(key)) key = key.replace(/^ORS_API_KEY\s*=\s*/i, '');
  return key.replace(/^['"]|['"]$/g, '').trim();
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    }
  });
}

function keyCandidates(clientKey) {
  const candidates = [
    { source: 'browser', key: normalizeKey(clientKey) },
    { source: 'server', key: normalizeKey(process.env.ORS_API_KEY || BUNDLED_ORS_API_KEY) }
  ];
  const seen = new Set();
  return candidates.filter(({ key }) => {
    if (!key || key.length > 512 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function copySafeHeaders(input) {
  const source = input && typeof input === 'object' ? input : {};
  const headers = new Headers();
  const accept = source.accept || source.Accept;
  const contentType = source['content-type'] || source['Content-Type'];
  if (accept) headers.set('Accept', String(accept));
  if (contentType) headers.set('Content-Type', String(contentType));
  return headers;
}

function prepareUpstream(payload, apiKey) {
  const target = new URL(String(payload.url || ''));
  if (target.protocol !== 'https:' || target.hostname !== ORS_HOST) {
    throw new Error('Only api.openrouteservice.org requests are allowed.');
  }
  if (!ALLOWED_PATH_PREFIXES.some((prefix) => target.pathname.startsWith(prefix))) {
    throw new Error('Unsupported OpenRouteService endpoint.');
  }

  const method = String(payload.method || 'GET').toUpperCase();
  if (!['GET', 'POST'].includes(method)) throw new Error('Unsupported request method.');

  target.searchParams.delete('api_key');
  const headers = copySafeHeaders(payload.headers);

  // ORS accepts Authorization for GET and POST. Geocoding also supports the
  // api_key query parameter; using it here avoids inconsistent geocoder gateways.
  if (target.pathname.startsWith('/geocode/')) target.searchParams.set('api_key', apiKey);
  else headers.set('Authorization', apiKey);

  return {
    target,
    init: {
      method,
      headers,
      body: method === 'POST' && payload.body != null ? String(payload.body) : undefined
    }
  };
}

export default {
  async fetch(request) {
    if (request.method === 'GET') {
      return json({
        ok: true,
        service: 'Waypoint OpenRouteService proxy',
        configured: Boolean(normalizeKey(process.env.ORS_API_KEY || BUNDLED_ORS_API_KEY))
      });
    }

    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }

    const candidates = keyCandidates(payload.clientApiKey);
    if (!candidates.length) {
      return json({ error: 'No OpenRouteService key is configured.' }, 503, {
        'X-Waypoint-Key-Source': 'none'
      });
    }

    let lastResponse = null;
    let lastSource = candidates[0].source;

    try {
      for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index];
        lastSource = candidate.source;
        const { target, init } = prepareUpstream(payload, candidate.key);
        const upstream = await fetch(target, { ...init, signal: request.signal });
        lastResponse = upstream;

        // If a user-entered browser key is rejected, transparently retry with
        // the server/bundled key instead of dropping to straight-line routing.
        const retryAuth = (upstream.status === 401 || upstream.status === 403) && index < candidates.length - 1;
        if (!retryAuth) break;
      }

      if (!lastResponse) throw new Error('OpenRouteService returned no response.');

      const headers = new Headers({
        'Content-Type': lastResponse.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Waypoint-Key-Source': lastSource
      });
      for (const name of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
        const value = lastResponse.headers.get(name);
        if (value) headers.set(name, value);
      }

      return new Response(lastResponse.body, {
        status: lastResponse.status,
        headers
      });
    } catch (error) {
      return json({
        error: 'OpenRouteService request failed.',
        detail: error instanceof Error ? error.message : String(error)
      }, 502, { 'X-Waypoint-Key-Source': lastSource });
    }
  }
};
