// Load before app.js. Only an injected sender can receive events.
(function (root) {
  'use strict';

  function createAnalytics({ send, now = root.performance?.now?.bind(root.performance), visit } = {}) {
    if (typeof send !== 'function' || typeof now !== 'function') return null;
    if (visit === undefined) {
      try {
        if (root.crypto.randomUUID) visit = root.crypto.randomUUID();
        else {
          const b = root.crypto.getRandomValues(new Uint8Array(16));
          b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
          const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
          visit = [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
        }
      }
      catch { return null; } // No secure UUID available. Leave the game uninstrumented.
    }

    let flight = 0, mode = null, completedMs = 0, reportedMs = 0;
    let state = 'idle', since = 0, elapsed = 0;

    function emit(type, activeMs = 0, visitMs = completedMs) {
      const event = { type, visit, flight, mode, activeMs, visitMs };
      reportedMs = visitMs;
      // Snapshot now, run the optional sender outside the game callback.
      // A throwing or rejecting sender must never interrupt play.
      Promise.resolve().then(() => send(event)).catch(() => {});
    }

    function startFlight(gameMode) {
      if (state !== 'idle' || !['normal', 'hard', 'insane'].includes(gameMode)) return;
      // Keep the mode of this takeoff for every progress and completion event.
      mode = gameMode;
      flight++;
      elapsed = 0;
      since = now();
      state = 'playing';
      emit('flight_start');
    }

    function stopClock() {
      // Keep fractional milliseconds across pauses. Round only for reporting.
      elapsed += Math.max(0, now() - since);
    }

    function pause() {
      if (state !== 'playing') return;
      stopClock();
      state = 'paused';
      // Progress is a cumulative snapshot of the current flight, never a delta.
      const activeMs = Math.round(elapsed);
      const visitMs = completedMs + activeMs;
      if (visitMs > reportedMs) emit('visit_progress', activeMs, visitMs);
    }

    function resume() {
      if (state !== 'paused') return;
      since = now();
      state = 'playing';
    }

    function endFlight() {
      if (state === 'idle') return;
      if (state === 'playing') stopClock();
      state = 'idle';
      const activeMs = Math.round(elapsed);
      completedMs += activeMs;
      emit('flight_end', activeMs);
    }

    emit('page_load');
    return { startFlight, pause, resume, endFlight };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createAnalytics };
  else root.LittleUpdraftAnalytics = { createAnalytics };
})(globalThis);
