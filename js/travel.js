import { questionPool, QuestionGenerator, shuffle } from './question-generator.js';
import { config } from './config.js';

export const types = {ranking:'ランキング',basic_knowledge:'基礎知識'};
export const domains = ['地理','歴史','公民'];
export const gradeOf = scope => scope.level < 2 ? 4 : scope.level + 3;
export const masterFiles = ['kaido_knowledge_master_v02','social_knowledge_master_v01','social_basic_question_pool_v01'];
const checked = new Set(['reference_supported_editorial','constructed_and_checked','inherited_fact_checked','source_checked','derived_source_checked']);
export const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
const answerKey = value => normalize(value).replace(/都道府県$|[都府県]$/u,'');
const protectedPatterns = new Set(['prefecture_lookup','country_capital','history_chronology','history_person','route_identity','route_order','route_first','route_endpoint']);
const pattern = q => /prefecture_lookup|prefecture_location|prefecture_capital/.test(q.patternGroupId ?? q.promptPattern ?? '') ? 'prefecture_lookup' : q.patternGroupId ?? q.promptPattern;
export function buildTravel(kaido, common, basic) {
  return {kaido,common,basic, routes:kaido.routes,
    checkpoints:new Map(kaido.checkpoints.map(q=>[q.checkpointId,q])),
    links:new Map(common.rankingIndicatorLinks.map(q=>[q.rankingId,q])),
    entityLinks:new Map(common.rankingEntityLinks.map(q=>[q.rankingId+':'+q.entityId,q])),
    oldLinks:new Map(common.kaidoQuestionLinks.map(q=>[q.questionId,q])),
    sources:new Map(basic.sources.map(s=>[s.sourceId,s]))};
}
export async function loadTravel() {
  const data = await Promise.all(masterFiles.map(async name=>{
    const response=await fetch(new URL('../data/masters/'+name+'.json',import.meta.url));
    if (!response.ok) throw Error(name);
    return response.json();
  }));
  return buildTravel(...data);
}
export function basicEligible(q,grade,route,lanes,slot='normal_basic_gate') {
  return q.enabledByDefault===true && checked.has(q.verificationStatus) &&
    q.eligibleGameSlots.includes(slot) && q.examStartGrade<=grade &&
    q.eligibleRouteIds.includes(route) && q.allowedLaneCounts.includes(lanes) &&
    q.options.length===5 && new Set(q.options.map(o=>o.optionId)).size===5 &&
    new Set(q.options.map(o=>o.text)).size===5 && q.options.filter(o=>o.optionId===q.correctOptionId).length===1;
}
export function categoriesFor(travel,scope,route,type,lanes) {
  if(type==='ranking') return scope.categories;
  return domains.map(id=>({id,name:id,questions:travel.basic.questions.filter(q=>q.examDomain===id &&
    basicEligible(q,gradeOf(scope),route,lanes))}));
}
export function basicQuestion(raw,lanes,random=Math.random,travel) {
  const adapt=o=>({...o,entityId:o.optionId,name:o.text,shortName:o.text});
  const answer=adapt(raw.options.find(o=>o.optionId===raw.correctOptionId));
  const options=shuffle([answer,...shuffle(raw.options.filter(o=>o.optionId!==raw.correctOptionId),random).slice(0,lanes-1).map(adapt)],random);
  const link=travel.oldLinks.get(raw.questionId);
  return {...raw, coverageGroupId:raw.coverageGroupId??link?.coverageGroupId, type:'basic_knowledge',title:raw.category??raw.examDomain,answer,options,
    answerIndex:options.findIndex(o=>o.entityId===answer.entityId),categoryId:raw.examDomain,
    sources:raw.sourceIds.map(id=>travel.sources.get(id)).filter(Boolean),
    masterVersion:travel.basic.metadata.masterVersion,
    ranking:{id:raw.knowledgeId,title:raw.category??raw.examDomain,valid:[],valuePrecision:'published'}};
}
function permutations(items) {
  if(items.length===1) return [items];
  return items.flatMap((item,i)=>permutations(items.filter((_,j)=>i!==j)).map(rest=>[item,...rest]));
}
function rankingQuestion(item,generator,category,travel,version) {
  let q;
  if(item.type==='sequence') {
    const entries=item.sequence;
    if(entries.length!==3 || generator.lanes>6 || new Set(entries.map(e=>e.value)).size!==3) return null;
    const options=permutations(entries).map(order=>({entityId:order.map(e=>e.entityId).join('>'),name:order.map(e=>e.name).join(' → '),shortName:order.map(e=>e.shortName).join(' → '),order}));
    const answer=options[0];
    q=generator.place({...item,answer,options:[answer,...shuffle(options.slice(1),generator.random).slice(0,generator.lanes-1)],
      title:item.ranking.title,prompt:'1位から3位まで正しい順番は？',detail:'順位の並べ替え'});
  } else q=generator.materialize(item);
  const link=travel.links.get(q.ranking.id);
  const entityLink=travel.entityLinks.get(q.ranking.id+':'+q.answer.entityId);
  const correct=q.answer.entityId;
  const optionIds=['highest','lowest'].includes(q.type)?q.options.map(o=>o.entityId).sort().join(','):'';
  const questionId=['ranking',version,q.ranking.id,q.type,item.nationalMinimum?'national':'choice',item.entity?.entityId??'',correct,optionIds].join(':');
  return {...q,questionId,questionType:'ranking',format:q.type,rankingId:q.ranking.id,categoryId:category.id,
    knowledgeId:link?.knowledgeId??q.ranking.id,answerAssociatedKnowledgeId:entityLink?.relatedKnowledgeId,coverageGroupId:link?.coverageGroupId??q.ranking.id,
    topicGroupId:link?.coverageGroupId??q.ranking.id,questionFamilyId:q.ranking.id,
    answerKey:q.answer.name,patternGroupId:q.type==='reverse'?'ranking_reverse':null,
    relatedRankingIds:q.type==='reverse'?q.options.map(o=>o.ranking.id):[q.ranking.id],
    correctOptionId:correct,explanation:q.answer.name,source:q.ranking.source,yearOrPeriod:q.ranking.period??q.ranking.year,
    masterVersion:version,priority:item.priority};
}
export function emptyHistory() { return {cycle:1,seen:{},prompts:{},recent:[],misses:[],results:{}}; }
export function newCycle(history) { return {...history,cycle:history.cycle+1,seen:{},prompts:{}}; }
export function fingerprint(q) {
  const raw=q.normalizedAnswerKey??q.answerTextKey??q.answerKey??q.answer.name;
  return {id:q.questionId,prompt:normalize(q.questionType==='ranking'?q.title+' '+q.prompt:q.prompt),text:normalize(q.prompt),
    answer:answerKey(raw),answerText:normalize(q.answer.name),family:q.questionFamilyId,
    coverage:q.coverageGroupId??q.knowledgeId,topic:q.topicGroupId,pattern:pattern(q)};
}
export function eligible(history,q,{review=false}={}) {
  const f=fingerprint(q);
  if(!review&&(history.seen[f.id] || history.prompts[f.prompt])) return false;
  if(review&&history.recent.some(r=>r.id===f.id||r.prompt===f.prompt))return false;
  const recent=history.recent;
  if(recent.slice(-3).some(r=>(f.family&&r.family===f.family)||r.answer===f.answer||r.answerText===f.answerText)) return false;
  if(recent.slice(-2).some(r=>(f.coverage&&r.coverage===f.coverage)||(f.topic&&r.topic===f.topic))) return false;
  const last=recent.at(-1);
  if(last && f.pattern && protectedPatterns.has(f.pattern) && last.pattern===f.pattern) return false;
  if(last && ((last.answer.length>=3&&f.text.includes(last.answer))||(f.answer.length>=3&&last.text.includes(f.answer)))) return false;
  return true;
}
export function displayed(history,q) {
  const f=fingerprint(q);
  history.seen[f.id]=true; history.prompts[f.prompt]=true;
  history.recent=[...history.recent.slice(-2),f];
}
export function scored(history,q,selected,correct) {
  history.results[q.questionId]={correct,date:new Date().toISOString()};
  if (!correct) {
    const entry={question:q,selected};
    const i=history.misses.findIndex(m=>m.question.questionId===q.questionId);
    if(i>=0) history.misses[i]=entry; else history.misses.push(entry);
  } else history.misses=history.misses.filter(m=>m.question.questionId!==q.questionId);
}
export class Scheduler {
  constructor({travel,categories,lanes,questionType,history,version,random=Math.random,weakness=()=>0}) {
    Object.assign(this,{travel,categories,lanes,questionType,history,version,random,weakness});
    this.generator=new QuestionGenerator(categories.map(c=>({...c,rankings:c.rankings??[]})),lanes,{random,weakness});
    this.pools=new Map(categories.map(c=>[c.id,questionType==='ranking'?questionPool(c,lanes):c.questions]));
  }
  candidates(category) {
    const source=this.pools.get(category.id)??[];
    const candidates=[];
    for(const item of shuffle(source,this.random)) {
      const q=this.questionType==='ranking'?rankingQuestion(item,this.generator,category,this.travel,this.version):basicQuestion(item,this.lanes,this.random,this.travel);
      if(q && eligible(this.history,q)) candidates.push(q);
    }
    return candidates;
  }
  next(categories,checkpoint,hard=false) {
    for (const category of categories) {
      let candidates=this.candidates(category);
      if(!candidates.length) continue;
      if(this.questionType==='ranking'){
        const formats=[...new Set(candidates.map(q=>q.type))];
        const formatWeight=type=>(category.weights?.[type]??config.questionWeights[type]??1)*(hard&&['reverse','sequence'].includes(type)?2:1);
        let target=this.random()*formats.reduce((n,type)=>n+formatWeight(type),0);
        const type=formats.find(type=>(target-=formatWeight(type))<0)??formats.at(-1);
        candidates=candidates.filter(q=>q.type===type);
      }
      const weight=q=>{
        let w=this.questionType==='ranking'?(q.priority??1)*(1+config.importanceWeight*(q.ranking.importance??1)) : q.priority==='core'?3:1;
        w*=1+config.weaknessWeight*this.weakness(q.ranking.id);
        if(hard) w*=q.checkpointId&&q.checkpointId===checkpoint?.checkpointId?20:q.physicalPlaceId&&q.physicalPlaceId===checkpoint?.physicalPlaceId?12:q.routeId&&q.routeId!=='common'?4:1;
        return w;
      };
      let target=this.random()*candidates.reduce((n,q)=>n+weight(q),0);
      const q=candidates.find(q=>(target-=weight(q))<0)??candidates.at(-1);
      displayed(this.history,q);
      return q;
    }
    return null;
  }
}
export function nextCheckpoint(travel,routeId,journey) {
  const route=travel.routes.find(r=>r.routeId===routeId);
  return travel.checkpoints.get(route.checkpointIds[journey.routes[routeId]?.next??0]);
}
export function arrival(travel,routeId,journey) {
  const checkpoint=nextCheckpoint(travel,routeId,journey);
  if(!checkpoint) return null;
  const progress=journey.routes[routeId]??={next:0,round:1};
  progress.next++;
  const fresh=!journey.stamps[checkpoint.stampId];
  if(fresh) journey.stamps[checkpoint.stampId]={date:new Date().toISOString(),checkpointId:checkpoint.checkpointId,routeId};
  return {...checkpoint,fresh};
}
export function preflight(options,quota=5) {
  const history=structuredClone(options.history);
  const scheduler=new Scheduler({...options,history});
  const count=new Map(options.categories.map(c=>[c.id,0]));
  const journey=structuredClone(options.journey??{routes:{},stamps:{},bonus:{}});
  for(let i=0;i<options.categories.length*quota;i++) {
    const preferred=options.categories.filter(c=>count.get(c.id)<quota).sort((a,b)=>count.get(a.id)-count.get(b.id));
    const hard=(i+1)%5===0;
    const q=scheduler.next(preferred,nextCheckpoint(options.travel,options.routeId??'tokaido',journey),hard);
    if(hard) arrival(options.travel,options.routeId??'tokaido',journey);
    if(!q) {
      const shortage=options.categories.filter(c=>count.get(c.id)<quota).map(c=>c.name+' '+count.get(c.id)+'/'+quota+'問');
      return {ok:false,count:Object.fromEntries(count),reason:'近接・重複制限のため必要な出題順を確保できません。候補不足：'+shortage.join('、')+'。分野や学習範囲を変更してください。'};
    }
    count.set(q.categoryId,count.get(q.categoryId)+1);
  }
  return {ok:true,count:Object.fromEntries(count)};
}

export function seededRandom(seed) {
  return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
}
