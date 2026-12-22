import { questionPool } from './question-generator.js';

export const masterUrl = new URL('../data/masters/social_ranking_master_v03.json', import.meta.url);
const acceptedVerification = new Set(['primary_checked', 'secondary_checked']);
const requiredRules = ['missing', 'ties', 'scope', 'reverse', 'approval', 'rounded',
  'publishedRounded', 'missingRank', 'laneCount', 'examFocus', 'scopeComparison', 'scopeShare'];

export function playableEntries(ranking) {
  const entries = ranking.entries ?? [];
  return entries.filter(entry =>
    typeof entry.entityId === 'string' && entry.entityId && entry.shortName && entry.name &&
    Number.isFinite(entry.value) &&
    entries.filter(other => other.entityId === entry.entityId ||
      other.name === entry.name || other.shortName === entry.shortName).length === 1
  ).sort((a, b) => b.value - a.value);
}

function isNationalScope(scope) {
  return /^(公表値の上位抜粋|(?:全)?47都道府県|全国上位|全国$)/.test(scope);
}

function coversAllPrefectures(ranking, valid) {
  return ranking.entityType === 'prefecture' && /^(?:全)?47都道府県/.test(ranking.rankScope) &&
    valid.length === 47 && Array.from({ length: 47 }, (_, i) =>
      'pref_' + String(i+1).padStart(2,'0')).every(id => valid.some(entry=>entry.entityId===id));
}

function roundWidth(ranking, entries) {
  if (ranking.valuePrecision === 'published') return 0;
  if (Number.isFinite(ranking.roundingWidth) && ranking.roundingWidth > 0) return ranking.roundingWidth;
  const places = Math.max(0,...entries.map(entry=>String(entry.value).split('.')[1]?.length ?? 0));
  const step = 10 ** -places;
  for (const factor of [1000,100,10]) {
    if (entries.length && entries.every(entry=>Math.round(entry.value/step)%factor===0)) return step*factor;
  }
  return step;
}

function prepareRanking(ranking, categoryId) {
  const valid = playableEntries(ranking).map(entry=>({
    ...entry,
    share: Number.isFinite(ranking.nationalTotal) && ranking.nationalTotal > 0 && Number.isFinite(entry.share)
      ? entry.value / ranking.nationalTotal * 100
      : null
  }));
  const comparisonOnly = ranking.comparisonOnly === true || categoryId === 'climate' || ranking.entityType === 'station' ||
    valid.every(entry=>entry.rank === null || entry.rank === undefined) ||
    /(?:掲載.*内|^収録|産業中分類.+業種$)/.test(ranking.rankScope ?? '');
  const known = comparisonOnly || ranking.valuePrecision === 'rounded_chart' ? [] : valid.filter(entry=>
    Number.isInteger(entry.rank) && entry.rank > 0 && entry.tied !== true &&
    ranking.entries.filter(other=>other.rank===entry.rank || other.value===entry.value).length===1
  ).sort((a,b)=>a.rank-b.rank);
  const national = isNationalScope(ranking.rankScope ?? '') || ranking.nationalRank === true ||
    (/全国1位/.test(ranking.notes ?? '') && /(?:首位のみ明示|^公表図の掲載|^栽培面積上位)/.test(ranking.rankScope ?? ''));
  return {
    ...ranking, valid, known, comparisonOnly, national,
    nationalMinimum:ranking.allowNationalMinimum === true && coversAllPrefectures(ranking,valid),
    roundingWidth:roundWidth(ranking,valid),
    minGap:Math.max(ranking.minComparisonGapRatio ?? 0,
      ['rounded_chart','published_provisional'].includes(ranking.valuePrecision) ? .02 : 0)
  };
}

export function prepareMaster(raw) {
  if (!raw || typeof raw.version !== 'string' || !raw.version || !Array.isArray(raw.categories) ||
      !Array.isArray(raw.rankings) || !requiredRules.every(key=>typeof raw.rules?.[key]==='string')) {
    throw new Error('ランキングマスターの形式が正しくありません。');
  }
  const approved = raw.rankings.filter(ranking => ranking.enabledByDefault === true &&
    acceptedVerification.has(ranking.verificationStatus) && ranking.source?.name &&
    /^https:\/\//.test(ranking.source?.url ?? '') &&
    (Number.isInteger(ranking.year) || ranking.period || ['river','lake','mountain'].includes(ranking.entityType)) &&
    Array.isArray(ranking.allowedQuestionTypes) && Array.isArray(ranking.entries) &&
    [undefined,'descending'].includes(ranking.rankDirection));
  const categories = raw.categories.filter(category=>category.enabled !== false)
    .sort((a,b)=>(a.order??Infinity)-(b.order??Infinity)).map(category=>({
      ...category,
      rankings:approved.filter(ranking=>ranking.categoryId===category.id)
        .map(ranking=>prepareRanking(ranking,category.id))
    }));
  return { version: raw.version, asOf: raw.asOf, rules: raw.rules, categories, catalog:raw.rankings };
}

export function activeCategories(master, lanes) {
  return master.categories.filter(category => questionPool(category,lanes).some(item=>item.type!=='sequence'));
}

export async function loadMaster() {
  const response = await fetch(masterUrl);
  if (!response.ok) throw new Error('ランキングデータを読み込めませんでした。');
  return prepareMaster(await response.json());
}
