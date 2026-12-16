// Cloudflare Workers module. Bind a private D1 database as DB.
// ALLOWED_ORIGIN is an exact HTTPS origin, without a path or trailing slash.
const MAX_BYTES = 512;
const MAX_FLIGHT = 100_000;
const MAX_MS = 7 * 24 * 60 * 60 * 1000;
const VISIT = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FIELDS = ['type', 'visit', 'flight', 'mode', 'activeMs', 'visitMs'];
const PLAIN_TEXT = /^text\/plain(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;

function validEvent(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== FIELDS.length ||
      !FIELDS.every(key => Object.hasOwn(value, key))) return false;

  const { type, visit, flight, mode, activeMs, visitMs } = value;
  if (typeof visit !== 'string' || !VISIT.test(visit)) return false;
  if (!Number.isSafeInteger(flight) || flight < 0 || flight > MAX_FLIGHT ||
      !Number.isSafeInteger(visitMs) || visitMs < 0 || visitMs > MAX_MS ||
      !Number.isSafeInteger(activeMs) || activeMs < 0 || activeMs > visitMs) return false;

  if (type === 'page_load') return flight === 0 && mode === null && visitMs === 0;
  if (flight === 0 || !['normal', 'hard', 'insane'].includes(mode)) return false;
  return (type === 'flight_start' && activeMs === 0) ||
    type === 'visit_progress' || type === 'flight_end';
}

// Enforce the limit even on streamed requests with no Content-Length.
async function readEvent(request) {
  const length = request.headers.get('Content-Length');
  if (length !== null && !/^\d+$/.test(length)) return { error: 400 };
  if (Number(length) > MAX_BYTES) return { error: 413 };
  if (!request.body) return { error: 400 };

  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let used = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (used + value.byteLength > MAX_BYTES) {
        reader.cancel().catch(() => {});
        return { error: 413 };
      }
      bytes.set(value, used);
      used += value.byteLength;
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used));
    const event = JSON.parse(text);
    return validEvent(event) ? { event } : { error: 400 };
  } catch {
    return { error: 400 };
  } finally {
    reader.releaseLock();
  }
}

// Check the pre-event flight in the same D1 batch as the flight write.
// A late start can fill in a missing start but cannot advance the tab total.
// A conflicting mode (including legacy NULL), duplicate end or stale progress
// must not affect either total. Flight 0 is reserved for the global page load.
const VISIT_SQL = `
  INSERT INTO visits (visit, loaded, active_ms)
  VALUES (?1, ?2 = 'page_load', ?3)
  ON CONFLICT (visit) DO UPDATE SET
    loaded = max(visits.loaded, excluded.loaded),
    active_ms = max(visits.active_ms, excluded.active_ms)
  WHERE (excluded.loaded > visits.loaded OR excluded.active_ms > visits.active_ms)
    AND NOT EXISTS (
      SELECT 1 FROM flights
      WHERE visit = ?1 AND flight = ?4
        AND (mode IS NOT ?5 OR ?2 = 'flight_start' OR active_ms IS NOT NULL
             OR (?2 = 'visit_progress' AND observed_ms >= ?6))
    )`;

// Only real starts set started. The first end freezes both duration columns,
// including a zero-duration end. Receipt timestamps are independent and may
// arrive in either order. Never assign a mode to an existing legacy row.
const FLIGHT_SQL = `
  INSERT INTO flights (visit, flight, mode, started, active_ms, observed_ms, started_at, completed_at)
  VALUES (?1, ?2, ?3, ?4 = 'flight_start',
          CASE WHEN ?4 = 'flight_end' THEN ?5 END, ?5,
          CASE WHEN ?4 = 'flight_start' THEN ?6 END,
          CASE WHEN ?4 = 'flight_end' THEN ?6 END)
  ON CONFLICT (visit, flight) DO UPDATE SET
    started = max(flights.started, excluded.started),
    started_at = coalesce(flights.started_at, excluded.started_at),
    active_ms = coalesce(flights.active_ms, excluded.active_ms),
    completed_at = coalesce(flights.completed_at, excluded.completed_at),
    observed_ms = coalesce(flights.active_ms, excluded.active_ms,
                           max(flights.observed_ms, excluded.observed_ms))
  WHERE flights.mode = excluded.mode AND (
    excluded.started > flights.started OR
    (flights.active_ms IS NULL AND
      (excluded.active_ms IS NOT NULL OR excluded.observed_ms > flights.observed_ms))
  )`;

async function record(db, { type, visit, flight, mode, activeMs, visitMs }) {
  const key = visit.toLowerCase();
  const writes = [db.prepare(VISIT_SQL).bind(key, type, visitMs, flight, mode, activeMs)];
  if (type !== 'page_load') {
    writes.push(db.prepare(FLIGHT_SQL).bind(key, flight, mode, type, activeMs, Date.now()));
  }
  const results = await db.batch(writes);
  return results.length === writes.length && results.every(result => result.success);
}

export default {
  async fetch(request, env) {
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    const reply = status => new Response(null, { status, headers });
    const url = new URL(request.url);
    if (url.pathname !== '/event' || url.search) return reply(404);

    const origin = request.headers.get('Origin');
    if (!origin || !origin.startsWith('https://') || origin !== env.ALLOWED_ORIGIN ||
        request.headers.has('Cookie') || request.headers.has('Authorization') ||
        request.headers.has('Referer')) return reply(403);

    headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') {
      if (request.headers.get('Access-Control-Request-Method') !== 'POST') return reply(405);
      headers.set('Access-Control-Allow-Methods', 'POST');
      headers.set('Access-Control-Allow-Headers', 'Content-Type');
      return reply(204);
    }
    if (request.method !== 'POST') return reply(405);
    if (!PLAIN_TEXT.test(request.headers.get('Content-Type') || '') ||
        request.headers.has('Content-Encoding')) return reply(415);

    const { event, error } = await readEvent(request);
    if (error) return reply(error);
    try {
      return reply(await record(env.DB, event) ? 204 : 503);
    } catch {
      // Never echo or log a request, visitor data or database errors.
      return reply(503);
    }
  }
};
