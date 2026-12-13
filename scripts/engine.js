/* Shared browser/Node simulation. Fixed 120 Hz steps make motion frame-rate independent. */
(function (root) {
  'use strict';
  const C = Object.freeze({ width: 420, height: 640, floor: 574, birdX: 112, radius: 14, gravity: 1250, flap: -365, speed: 155, pipeWidth: 66, gap: 178, spacing: 240, step: 1 / 120 });
  function circleRect(x, y, r, rx, ry, w, h) {
    const dx = x - Math.max(rx, Math.min(x, rx + w));
    const dy = y - Math.max(ry, Math.min(y, ry + h));
    return dx * dx + dy * dy <= r * r;
  }
  function movingGapLimit(mode, score, towerNumber) {
    if (mode !== 'hard' || score < 50) return C.gap;
    const first = score < 100 ? 51 : 101;
    const interval = score < 100 ? 5 : 3;
    const offset = towerNumber - first;
    if (offset % interval !== 0) return C.gap;
    // Cycle through three amplitudes without changing the tower-height random stream.
    const size = 1 + (Math.floor(offset / interval) % 3);
    return C.gap * (1 + 2 * size / 3);
  }
  function towerOpening(tower) {
    const maxGap = tower.maxGap ?? C.gap;
    if (maxGap === C.gap) return { top: tower.center - C.gap / 2, bottom: tower.center + C.gap / 2 };

    const peakX = C.birdX + 88;
    const travel = tower.x >= peakX ? C.width + C.pipeWidth - peakX : peakX + 220;
    const progress = Math.max(0, 1 - Math.abs(tower.x - peakX) / travel);
    const eased = progress * progress * (3 - 2 * progress);
    const half = (C.gap + (maxGap - C.gap) * eased) / 2;
    // Shift very wide openings just enough to leave both towers visible.
    const center = Math.max(20 + half, Math.min(tower.center, C.floor - 20 - half));
    return { top: center - half, bottom: center + half };
  }
  class Game {
    constructor(random = Math.random) { this.random = random; this.reset(); }
    start(mode) {
      if (mode !== 'normal' && mode !== 'hard') throw new RangeError('Unknown flight mode');
      this.reset(mode);
      this.flap();
    }
    get speed() {
      if (this.mode !== 'hard') return C.speed;
      return C.speed * Math.min(2, 1.05 ** Math.floor(this.score / 10));
    }
    reset(mode = this.mode ?? 'normal') { this.mode = mode; this.state = 'ready'; this.y = 270; this.velocity = 0; this.score = 0; this.time = 0; this.accumulator = 0; this.pipes = []; this.nextX = 480; }
    flap() { if (this.state === 'over') return; if (this.state === 'ready') this.state = 'playing'; this.velocity = C.flap; }
    update(dt) {
      if (this.state !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      // Discard long suspension gaps rather than teleporting after a hidden tab.
      this.accumulator += Math.min(dt, 0.1);
      while (this.accumulator + 1e-10 >= C.step && this.state === 'playing') { this.tick(); this.accumulator -= C.step; }
    }
    tick() {
      this.time += C.step;
      this.velocity += C.gravity * C.step;
      this.y += this.velocity * C.step;
      const travel = this.speed * C.step;
      this.nextX -= travel;
      if (this.nextX <= C.width + C.pipeWidth) {
        const number = this.score + this.pipes.filter(pipe => !pipe.scored).length + 1;
        const maxGap = movingGapLimit(this.mode, this.score, number);
        this.pipes.push({ x: this.nextX, center: 170 + this.random() * 220, scored: false, maxGap });
        this.nextX += C.spacing;
      }
      for (const pipe of this.pipes) pipe.x -= travel;
      const hit = this.y - C.radius <= 0 || this.y + C.radius >= C.floor || this.pipes.some(p => {
        const { top, bottom } = towerOpening(p);
        return circleRect(C.birdX, this.y, C.radius, p.x, 0, C.pipeWidth, top) ||
          circleRect(C.birdX, this.y, C.radius, p.x, bottom, C.pipeWidth, C.floor - bottom);
      });
      if (hit) { this.state = 'over'; return; }
      for (const p of this.pipes) if (!p.scored && p.x + C.pipeWidth < C.birdX - C.radius) { p.scored = true; this.score++; }
      this.pipes = this.pipes.filter(p => p.x + C.pipeWidth > -5);
    }
  }
  const api = { C, Game, circleRect, towerOpening };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LittleUpdraft = api;
})(globalThis);
