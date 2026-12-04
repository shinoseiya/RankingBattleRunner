import { questionPool } from './question-generator.js';

export function playableEntries(ranking) {
  const entries = ranking.entries ?? [];
  return entries.filter(entry =>
    typeof entry.entityId === 'string' && entry.shortName && entry.name &&
    Number.isInteger(entry.rank) && entry.rank > 0 && Number.isFinite(entry.value) &&
    entries.filter(other => other.rank === entry.rank || other.value === entry.value ||
      other.entityId === entry.entityId || other.name === entry.name || other.shortName === entry.shortName).length === 1
  ).sort((a, b) => a.rank - b.rank);
}

export function prepareMaster(raw) {
  return { ...raw, categories: raw.categories.filter(category => category.enabled !== false).map(category => ({
    ...category,
    rankings: category.rankings.filter(ranking => ranking.verificationStatus === 'verified' &&
      ranking.source?.name && /^https:\/\//.test(ranking.source?.url ?? '') &&
      (Number.isInteger(ranking.year) || ranking.period) &&
      Array.isArray(ranking.allowedQuestionTypes)).map(ranking => ({
      ...ranking, valid: playableEntries(ranking)
    }))
  })) };
}

export function activeCategories(master, lanes) {
  return master.categories.filter(category => questionPool(category,lanes).some(item=>item.type!=='sequence'));
}

export async function loadMaster() {
  const directory = new URL('../data/',import.meta.url);
  async function json(path) {
    const response = await fetch(new URL(path,directory));
    if (!response.ok) throw new Error('ランキングデータを読み込めませんでした。');
    return response.json();
  }
  const master = await json('categories.json');
  const categories = await Promise.all(master.categories.map(async category=>({
    ...category, rankings:category.enabled === false ? [] : await json('rankings/'+category.file)
  })));
  return prepareMaster({ ...master, categories });
}

