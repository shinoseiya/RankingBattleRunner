import { config, studyScopes } from './config.js';
import { activeCategories } from './ranking-manager.js';
import { questionPool } from './question-generator.js';

export const curriculumUrl = new URL('../data/curriculum-mapping.json',import.meta.url);
const depths = new Set(['basic','standard','advanced','expert']);

export function resolveCurriculum(ranking,mapping) {
  const fallback = mapping.categories?.[ranking.categoryId];
  const explicit = Object.hasOwn(ranking,'examStartGrade') || Object.hasOwn(ranking,'examStartTerm');
  const source = explicit ? ranking : mapping.rankings?.[ranking.id] ??
    (fallback?.rankingIds?.includes(ranking.id) ? fallback : null);
  if (!source || ![4,5,6].includes(source.examStartGrade) ||
      (source.examStartGrade===4 && !['first','second'].includes(source.examStartTerm)) ||
      (source.examStartTerm!==undefined && !['first','second'].includes(source.examStartTerm))) return null;
  const level = source.examStartGrade===4 ? (source.examStartTerm==='first'?0:1) : source.examStartGrade-3;
  const {schoolGrade,examStartGrade,examStartTerm,learningDepth,curriculumNote} = source;
  return {level,schoolGrade,examStartGrade,examStartTerm,
    learningDepth:depths.has(learningDepth)?learningDepth:'standard',curriculumNote};
}

export function buildCurriculum(master,mapping,common) {
  if (!mapping || typeof mapping.version!=='string' || !mapping.version) throw new Error('学年分類の形式が正しくありません。');
  const commonLinks=new Map((common?.rankingIndicatorLinks??[]).map(link=>[link.rankingId,link]));
  const classifications = new Map(master.catalog.map(ranking=>{
    const previous=resolveCurriculum(ranking,mapping);
    if(previous||Object.hasOwn(ranking,'examStartGrade')||Object.hasOwn(ranking,'examStartTerm')) return [ranking.id,previous];
    const link=commonLinks.get(ranking.id);
    if(!link) return [ranking.id,null];
    return [ranking.id,resolveCurriculum({...ranking,examStartGrade:link.examStartGrade,examStartTerm:'first'},mapping)];
  }));
  const scopes = new Map(studyScopes.map((scope,level)=>[scope.id,{
    ...scope, level, version:mapping.version,
    categories:master.categories.flatMap(category=>{
      const intended = master.catalog.filter(ranking=>ranking.categoryId===category.id &&
        (classifications.get(ranking.id)?.level??Infinity)<=level);
      if (!intended.length) return [];
      const rankings = category.rankings.filter(item=>(classifications.get(item.id)?.level??Infinity)<=level)
        .map(item=>({...item,curriculum:classifications.get(item.id)}));
      return [{...category,rankings,rankCap:scope.rankCap,weights:scope.weights,intendedCount:intended.length}];
    })
  }]));
  return {version:mapping.version,scopes,classifications};
}

export function scopeAvailability(scope,lanes) {
  const categories = activeCategories(scope,lanes);
  const rankingIds = new Set(categories.flatMap(category=>questionPool(category,lanes).map(item=>item.ranking.id)));
  const excluded = scope.categories.filter(category=>!categories.includes(category)).map(category=>({
    name:category.name, reason:category.rankings.length ? lanes+'択で使える問題が不足' : '通常出題できる確認済みデータが不足'
  }));
  return {categories,rankingIds,excluded,total:categories.length*config.courseQuota};
}

export async function loadCurriculum(master,common) {
  const response = await fetch(curriculumUrl);
  if (!response.ok) throw new Error('学年分類を読み込めませんでした。');
  return buildCurriculum(master,await response.json(),common);
}
