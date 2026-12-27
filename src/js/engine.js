// Проигрыватель RSVP: показывает слова по таймингу, не зная ничего об интерфейсе.
export class Player {
  constructor(cb = {}) {
    this.cb = cb;
    this.index = null;
    this.timing = null;
    this.wpm = 300;
    this.ramp = true;
    this.stopAtChapter = false;
    this.pos = 0;
    this.playing = false;
    this.phase = 'word';
    this.deadline = 0;
    this.rampN = 0;
    this.raf = 0;
    this._frame = this._frame.bind(this);
  }

  setBook(index, timing) { this.index = index; this.timing = timing; this.pos = 0; }
  setTiming(timing) { this.timing = timing; }

  get total() { return this.index ? this.index.total : 0; }

  _base() {
    const f = this.ramp ? 0.55 + 0.45 * Math.min(1, this.rampN / 8) : 1;
    return 60000 / (this.wpm * f);
  }

  seek(i) {
    if (!this.index) return;
    this.pos = Math.max(0, Math.min(this.total - 1, i | 0));
    this.phase = 'word';
    if (this.playing) this.deadline = performance.now() + this.timing.dur[this.pos] * this._base();
    this.cb.onWord?.(this.pos);
  }

  play() {
    if (this.playing || !this.index || !this.total) return;
    this.playing = true;
    this.rampN = 0;
    this.phase = 'word';
    this.deadline = performance.now() + this.timing.dur[this.pos] * this._base();
    this.cb.onWord?.(this.pos);
    this.cb.onState?.(true);
    this.raf = requestAnimationFrame(this._frame);
  }

  pause(reason = 'user') {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.cb.onState?.(false, reason);
  }

  _frame(now) {
    if (!this.playing) return;
    if (now - this.deadline > 300) this.deadline = now; // вкладка «заснула» — не догоняем рывком
    let guard = 0;
    while (this.playing && now >= this.deadline && guard++ < 3) this._advance(now);
    if (this.playing) this.raf = requestAnimationFrame(this._frame);
  }

  _advance() {
    const t = this.timing;
    const base = this._base();
    if (this.phase === 'word' && t.gap[this.pos] > 0) {
      this.phase = 'gap';
      this.deadline += t.gap[this.pos] * base;
      this.cb.onBlank?.(this.pos);
      return;
    }
    if (this.pos + 1 >= this.total) {
      this.cb.onAdvance?.(1);
      this.pause('end');
      return;
    }
    this.pos += 1;
    this.phase = 'word';
    this.rampN += 1;
    this.cb.onAdvance?.(1);
    if (this.stopAtChapter && t.chapterStart[this.pos]) {
      this.cb.onWord?.(this.pos);
      this.pause('chapter');
      return;
    }
    this.deadline += t.dur[this.pos] * this._base();
    this.cb.onWord?.(this.pos);
  }
}
