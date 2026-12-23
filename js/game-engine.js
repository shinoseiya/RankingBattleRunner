import { config } from './config.js';
import { shuffle, QuestionGenerator } from './question-generator.js';

export function courseTarget(mode, categoryCount) {
  return mode==='time' ? categoryCount*config.courseQuota : mode==='challenge' ? config.challengeQuota : Infinity;
}

export class Game {
  constructor({ mode, categories, lanes, version, scopeId, curriculumVersion, rulesVersion = config.rulesVersion, gateInterval = config.gateInterval, random = Math.random, weakness, emit = () => {} }) {
    Object.assign(this, { mode, categories, lanes, version, scopeId, curriculumVersion, rulesVersion, gateInterval, random, emit });
    this.generator = new QuestionGenerator(categories, lanes, {random, weakness});
    this.total = courseTarget(mode,categories.length);
    this.batchQuota = mode === 'challenge' ? config.challengeQuota : config.courseQuota;
    this.queue = [];
    this.deck = [];
    this.index = 0;
    this.category = mode === 'endless' ? this.randomCategory() : categories[0];
    this.elapsed = 0;
    this.launchAt = 0;
    this.nextGate = this.gateInterval;
    this.selected = Math.floor((lanes - 1) / 2);
    this.phase = 'countdown';
    this.phaseStart = null;
    this.correct = 0;
    this.wrong = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.batchCorrect = 0;
    this.lives = config.lives;
    this.attempts = [];
    this.misses = [];
    this.count = null;
    this.setQuestion();
  }

  randomCategory() {
    if (!this.deck.length) this.deck = shuffle(this.categories, this.random);
    if (this.deck[0] === this.category && this.deck.length > 1) this.deck.push(this.deck.shift());
    return this.deck.shift();
  }

  setQuestion() {
    if (!this.queue.length) this.queue = this.generator.next(this.category, this.batchQuota - this.batchCorrect);
    const next = this.queue.shift();
    const sameOrder = next.step > 1 && next.options.every((option,index)=>option.entityId===this.question.options[index].entityId);
    this.question = sameOrder ? this.generator.retry(next) : next;
    this.decision = null;
    this.retrying = false;
  }

  update(timestamp) {
    if (this.phase === 'paused' || this.phase === 'finished') return;
    this.phaseStart ??= timestamp;
    if (this.phase === 'countdown') {
      const passed = timestamp - this.phaseStart;
      const count = Math.ceil((config.countdown - passed) / 1000);
      if (count > 0) {
        if (count !== this.count) { this.count = count; this.emit('count', count); }
        return;
      }
      this.phase = 'running';
      this.launchAt = this.phaseStart + config.countdown;
      this.emit('start');
    }
    const activeTime = Math.max(this.elapsed, timestamp - this.launchAt);
    while (this.phase === 'running' && activeTime >= this.nextGate) {
      this.elapsed = this.nextGate;
      this.crossGate();
      this.nextGate += this.gateInterval;
    }
    if (this.phase === 'running') this.elapsed = activeTime;
  }

  select(lane, timestamp) {
    if (this.phase !== 'running') return false;
    this.update(timestamp);
    if (this.phase !== 'running' || !Number.isInteger(lane) || lane < 0 || lane >= this.lanes) return false;
    const changed = this.selected !== lane;
    this.selected = lane;
    const visibleTime = this.elapsed - (this.nextGate - this.gateInterval) - config.readableAfter;
    this.decision = visibleTime >= 0 ? visibleTime : null;
    if (changed) this.emit('move', lane);
    return changed;
  }

  pause(timestamp) {
    if (this.phase !== 'running' && this.phase !== 'countdown') return false;
    const isCountdown = this.phase === 'countdown';
    if (!isCountdown) this.update(timestamp);
    if (this.phase !== 'running' && this.phase !== 'countdown') return false;
    this.pausedFrom = this.phase;
    this.countdownElapsed = isCountdown && this.phaseStart !== null ? timestamp - this.phaseStart : 0;
    this.phase = 'paused';
    return true;
  }

  resume(timestamp) {
    if (this.phase !== 'paused') return false;
    this.phase = this.pausedFrom;
    if (this.phase === 'countdown') this.phaseStart = timestamp - this.countdownElapsed;
    else this.launchAt = timestamp - this.elapsed;
    return true;
  }

  crossGate() {
    const question = this.question;
    const correct = this.selected === question.answerIndex;
    this.attempts.push({
      categoryId: this.category.id, rankingId: question.ranking.id,
      type: question.type, correct, first: !this.retrying, decision: this.decision, date: new Date().toISOString()
    });
    this.emit(correct ? 'correct' : 'wrong', { question, lane: this.selected, correct, time: this.elapsed });
    if (correct) {
      this.correct++;
      this.batchCorrect++;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      if (this.combo % 5 === 0) this.emit('combo', this.combo);
    } else {
      this.wrong++;
      this.combo = 0;
      this.misses.push({ question, selected: question.options[this.selected] });
      if (this.mode === 'endless') this.lives--;
    }
    if (this.correct === this.total || this.lives === 0) {
      this.phase = 'finished';
      this.emit('finish', correct);
      return;
    }
    if (correct) {
      if (this.batchCorrect === this.batchQuota) {
        this.batchCorrect = 0;
        this.category = this.mode === 'endless' ? this.randomCategory() : this.categories[++this.index];
        this.emit('course', this.category);
      }
      this.setQuestion();
    } else {
      this.retrying = true;
      this.question = this.generator.retry(question);
      this.decision = null;
    }
  }
}

