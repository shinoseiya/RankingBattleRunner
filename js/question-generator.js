import { config } from './config.js';

export function shuffle(array, random = Math.random) {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function questionPool(category, lanes) {
  const pool = [];
  for (const ranking of category.rankings) {
    const { valid, allowedQuestionTypes: allowed } = ranking;
    if (valid.length < lanes) continue;
    for (const type of ['highest', 'lowest']) {
      if (!allowed.includes(type)) continue;
      for (let start = 0; start <= valid.length - lanes; start++) {
        const options = valid.slice(start, start + lanes);
        const answer = options[type === 'highest' ? 0 : options.length - 1];
        pool.push({ type, ranking, answer, options, key: ranking.id + ':' + type + ':' + answer.entityId });
      }
    }
    if (allowed.includes('specified_rank')) {
      for (const answer of valid.filter(entry => entry.rank <= 5 || ranking.extraRanks?.includes(entry.rank))) {
        pool.push({ type: 'specified_rank', ranking, answer, key: ranking.id + ':rank:' + answer.rank });
      }
    }
    if (allowed.includes('sequence')) {
      const sequence = valid.slice(0, config.maxSequence).filter((entry, index, entries) =>
        entries.slice(0, index + 1).every((item, position) => item.rank === position + 1));
      if (sequence.length >= 2) pool.push({ type: 'sequence', ranking, sequence, key: ranking.id + ':sequence' });
    }
  }
  const reverse = new Map();
  for (const ranking of category.rankings.filter(item => item.allowedQuestionTypes.includes('reverse'))) {
    const group = ranking.reverseGroup ?? ranking.entityType;
    for (const entry of ranking.valid) {
      const key = JSON.stringify([group, entry.entityId, ranking.period ?? ranking.year, ranking.rankScope ?? '全国']);
      if (!reverse.has(key)) reverse.set(key, { options: [], entity: entry, scope: ranking.rankScope });
      reverse.get(key).options.push({
        ...entry, entityId: ranking.id, name: ranking.title, shortName: ranking.shortTitle ?? ranking.title, ranking
      });
    }
  }
  for (const [key, { options, entity, scope }] of reverse) {
    if (options.length < lanes || new Set(options.map(item=>item.shortName)).size !== options.length) continue;
    for (const answer of options) {
      if (answer.rank > 5 || options.filter(item => item.rank === answer.rank).length !== 1) continue;
      pool.push({
        type: 'reverse', ranking: answer.ranking, answer, options, entity, scope,
        key: key + ':' + answer.rank
      });
    }
  }
  return pool.filter(item => config.questionWeights[item.type] > 0);
}

function weighted(items, weight, random) {
  let target = random() * items.reduce((sum, item) => sum + weight(item), 0);
  return items.find(item => (target -= weight(item)) < 0) ?? items.at(-1);
}

export class QuestionGenerator {
  constructor(categories, lanes, { random = Math.random, weakness = () => 0 } = {}) {
    this.random = random;
    this.weakness = weakness;
    this.lanes = lanes;
    this.pools = new Map(categories.map(category => [category.id, questionPool(category, lanes)]));
    this.laneUse = Array(lanes).fill(0);
    this.typeUse = {};
    this.previous = new Map();
  }

  next(category, remaining) {
    const allowed = this.pools.get(category.id).filter(item => item.type !== 'sequence' || remaining >= 2);
    const alternatives = allowed.filter(item => item.key !== this.previous.get(category.id));
    const pool = alternatives.length ? alternatives : allowed;
    const availableTypes = [...new Set(pool.map(item => item.type))];
    const type = weighted(availableTypes, name => config.questionWeights[name] / (1 + (this.typeUse[name] ?? 0) ** 2), this.random);
    const item = weighted(pool.filter(candidate => candidate.type === type), candidate =>
      (1 + config.importanceWeight * (candidate.ranking.importance ?? 1)) *
      (1 + config.weaknessWeight * this.weakness(candidate.ranking.id)), this.random);
    this.typeUse[type] = (this.typeUse[type] ?? 0) + 1;
    this.previous.set(category.id, item.key);
    if (type === 'sequence') {
      const sequence = item.sequence.slice(0, remaining);
      return sequence.map((answer, index) => this.materialize({ ...item, answer, step: index + 1, length: sequence.length }));
    }
    return [this.materialize(item)];
  }

  materialize(item) {
    const { type, ranking, answer } = item;
    let distractors;
    if (item.options) {
      distractors = shuffle(item.options.filter(entry => entry.entityId !== answer.entityId), this.random).slice(0, this.lanes - 1);
    } else {
      const near = ranking.valid.filter(entry => entry.entityId !== answer.entityId)
        .sort((a, b) => Math.abs(a.rank - answer.rank) - Math.abs(b.rank - answer.rank))
        .slice(0, this.lanes + 1);
      distractors = shuffle(near, this.random).slice(0, this.lanes - 1);
    }
    const scope = ranking.rankScope ?? '全国';
    const prompts = {
      highest: ['最も' + ranking.high + 'のは？', '表示された選択肢で比べよう'],
      lowest: ['最も' + ranking.low + 'のは？', '表示された選択肢で比べよう'],
      specified_rank: [scope + '第' + answer.rank + '位は？', '順位を思い出そう'],
      reverse: [item.entity?.name + 'が' + scope + '第' + answer.rank + '位の指標は？', '順位に合う指標を選ぼう'],
      sequence: ['第' + answer.rank + '位を通過しよう', '連続順位　' + item.step + ' ／ ' + item.length]
    };
    const [prompt, detail] = prompts[type];
    const options = [answer, ...distractors];
    const question = { ...item, options, prompt, detail, title: type === 'reverse' ? '順位から指標を探そう' : ranking.title };
    return this.place(question);
  }

  place(question, excluded = -1) {
    const indices = this.laneUse.map((_, index) => index).filter(index => index !== excluded);
    const min = Math.min(...indices.map(index => this.laneUse[index]));
    const answerIndex = shuffle(indices.filter(index => this.laneUse[index] === min), this.random)[0];
    this.laneUse[answerIndex]++;
    const options = shuffle(question.options.filter(option => option.entityId !== question.answer.entityId), this.random);
    options.splice(answerIndex, 0, question.answer);
    return { ...question, options, answerIndex };
  }

  retry(question) {
    return this.place(question, question.answerIndex);
  }
}

