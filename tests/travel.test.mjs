import {readFileSync} from 'node:fs';
import {prepareMaster} from '../js/ranking-manager.js';
import {buildCurriculum,scopeAvailability} from '../js/curriculum.js';
import {buildTravel,categoriesFor,preflight,emptyHistory,eligible,fingerprint,displayed,newCycle,basicEligible,basicQuestion,arrival,Scheduler} from '../js/travel.js';
import {TravelGame,travelTarget} from '../js/travel-game.js';
import {config,answerInterval} from '../js/config.js';
import {conditionKey} from '../js/storage.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const read = path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url)));
const data=read('masters/social_ranking_master_v03.json');
const master=prepareMaster(data);
const travel=buildTravel(read('masters/kaido_knowledge_master_v02.json'),read('masters/social_knowledge_master_v01.json'),read('masters/social_basic_question_pool_v01.json'));
const curriculum=buildCurriculum(master,read('curriculum-mapping.json'));
const scope=curriculum.scopes.get('grade6');
const fixed=()=>{let seed=123456;return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)};
const journey=()=>({routes:{},stamps:{},bonus:{}});
function options(overrides={}) {
 const lanes=5,routeId='tokaido',questionType='basic_knowledge';
 return {travel,scope,lanes,routeId,questionType,mode:'time',categories:categoriesFor(travel,scope,routeId,questionType,lanes),history:emptyHistory(),journey:journey(),version:'v01',random:fixed(),persist:()=>{},emit:()=>{},...overrides};
}
test('original counts, links, unique question IDs and options',()=>{
 assert.equal(data.rankings.length,106);assert.equal(data.rankings.filter(r=>r.enabledByDefault).length,68);
 assert.equal(travel.kaido.checkpoints.length,223);assert.equal(travel.kaido.routes.reduce((n,r)=>n+r.postCount,0),215);
 assert.equal(travel.kaido.questions.length,257);assert.equal(travel.basic.questions.length,469);
 assert.equal(travel.common.knowledgeItems.length,1196);
 const ids=new Set();
 let num=0;for(const q of travel.basic.questions){
  assert(!ids.has(q.questionId));ids.add(q.questionId);assert.equal(q.options.length,5);assert.equal(q.options.filter(o=>o.optionId===q.correctOptionId).length,1);
  assert(q.sourceIds.every(id=>travel.sources.has(id)));
  if(q.enabledByDefault&&q.eligibleGameSlots.includes('normal_basic_gate'))num++;
  for(const lanes of [3,4,5]) {const made=basicQuestion(q,lanes,fixed(),travel);assert.equal(made.options.length,lanes);assert.equal(made.options.filter(o=>o.entityId===made.correctOptionId).length,1);}
 }
 assert.equal(num,407);
});
test('scheduler rejects repeats and preserves cooldown across cycles',()=>{
 const o=options();const scheduler=new Scheduler(o);
 let last;
 for(let i=0;i<30;i++){const q=scheduler.next(o.categories);assert(q);assert.equal(q.questionType,'basic_knowledge');assert(!eligible(o.history,q));last=q;}
 assert(!eligible(newCycle(o.history),last));
});
test('all routes grant one stamp each in actual post order and preserve stamps after a repeat',()=>{
 const j=journey();
 for(const r of travel.routes){for(const id of r.checkpointIds){const a=arrival(travel,r.routeId,j);assert.equal(a.checkpointId,id);assert(a.fresh);}assert.equal(arrival(travel,r.routeId,j),null);j.routes[r.routeId].next=0;assert.equal(arrival(travel,r.routeId,j).fresh,false);}
 assert.equal(Object.keys(j.stamps).length,215);
});
test('actual basic game uses ten seconds, repeats a miss, fifth correct grants stamp, and pauses optional time',()=>{
 const events=[];const o=options({emit:(...e)=>events.push(e)});const game=new TravelGame(o);
 game.phaseStart=0;game.update(3000);
 let time=3000;
 function answer(correct){const old=game.question;game.select(correct?old.answerIndex:(old.answerIndex+1)%game.lanes,time+1000);time+=game.gateInterval;game.update(time);return old;}
 assert.equal(game.gateInterval,10000);
 for(let i=0;i<4;i++)answer(true);
 const miss=answer(false);assert.equal(game.correct,4);assert.equal(game.question.questionId,miss.questionId);assert.notEqual(game.question.answerIndex,miss.answerIndex);assert(game.hard);
 answer(true);assert.equal(game.correct,5);assert.equal(game.wrong,1);assert.equal(game.phase,'checkpoint');assert.equal(Object.keys(o.journey.stamps).length,1);
 const elapsed=game.elapsed;time+=20000;game.update(time);assert.equal(game.elapsed,elapsed);
 assert.equal(game.attempts[5].first,false);
 game.resumeCheckpoint(time);assert.equal(game.phase,'running');answer(true);assert.equal(game.elapsed,7*game.gateInterval);
 assert.equal(game.correct,6);
});
test('both question types have their own deadline and repeat the same facts in different lanes until success',()=>{
 for(const questionType of ['ranking','basic_knowledge'])for(const lanes of [3,4,5]){
  const categories=questionType==='ranking'?scopeAvailability(scope,lanes).categories:categoriesFor(travel,scope,'tokaido',questionType,lanes).filter(c=>c.questions.length);
  const game=new TravelGame(options({questionType,lanes,categories,mode:'endless'}));
  game.phaseStart=0;game.update(config.countdown);
  const interval=answerInterval(questionType);
  assert.equal(interval,questionType==='ranking'?6000:10000);
  assert.equal(game.gateInterval,interval);
  game.update(config.countdown+interval-1);
  assert.equal(game.attempts.length,0);
  const original=game.question;
  const ids=q=>q.options.map(o=>o.entityId).sort();
  for(let retry=0;retry<2;retry++){
   const before=game.question;
   const deadline=game.launchAt+game.nextGate;
   game.select((before.answerIndex+1)%lanes,deadline-1);game.update(deadline);
   assert.equal(game.question.questionId,original.questionId);
   assert.equal(game.question.correctOptionId,original.correctOptionId);
   assert.deepEqual(ids(game.question),ids(original));
   assert.notEqual(game.question.answerIndex,before.answerIndex);
   assert.equal(game.correct,0);
  }
  const deadline=game.launchAt+game.nextGate;
  game.select(game.question.answerIndex,deadline-1);game.update(deadline);
  assert.equal(game.correct,1);assert.equal(game.wrong,2);
  assert.equal(game.elapsed,3*interval);
  assert.deepEqual(game.attempts.map(a=>a.first),[true,false,false]);
  assert.notEqual(game.question.questionId,original.questionId);
  assert.equal(JSON.parse(conditionKey(game))[4],interval);
 }
});
test('ranking candidates all in same selected range and unique answer, sequence is a single gate',()=>{
 for(const lanes of [3,4,5]) {
  const cats=scopeAvailability(scope,lanes).categories;
  const o=options({questionType:'ranking',categories:cats,lanes,version:master.version});
  const scheduler=new Scheduler(o);
  const formats=new Set();
  for(const cat of cats){const pool=scheduler.candidates(cat);for(const q of pool){formats.add(q.type);assert.equal(q.options.length,lanes);assert.equal(q.options.filter(o=>o.entityId===q.correctOptionId).length,1);assert(cat.rankings.some(r=>r.id===q.ranking.id));if(q.type==='reverse')assert(q.relatedRankingIds.every(id=>cat.rankings.some(r=>r.id===id)));if(q.type==='sequence')assert.deepEqual(q.answer.order.map(e=>e.rank),[1,2,3]);}}
  assert.equal(formats.size,5);
 }
});
test('grade, lane, route and mode eligibility and completion matrix',()=>{
 const matrix={passed:0,excluded:0,byType:{},byMode:{}};
 for(const route of travel.routes)for(const id of ['grade4-first','grade4-second','grade5','grade6'])for(const lanes of [3,4,5])for(const questionType of ['ranking','basic_knowledge']){
  const scope=curriculum.scopes.get(id);
  const all=categoriesFor(travel,scope,route.routeId,questionType,lanes);
  const cats=questionType==='ranking'?scopeAvailability(scope,lanes).categories:all.filter(c=>c.questions.length);
  for(const mode of ['time','challenge','endless']){
   const categories=mode==='challenge'?cats.slice(0,1):cats;
   if(!categories.length){matrix.excluded++;continue;}
   const o=options({scope,routeId:route.routeId,lanes,questionType,categories,mode});
   const pre=preflight({...o,random:fixed()},mode==='endless'?1:5);
   if(!pre.ok){matrix.excluded++;continue;}
   const game=new TravelGame(o);game.phaseStart=0;game.update(3000);
   let t=3000;
   const limit=mode==='endless'?5:travelTarget(mode,categories);
   for(let i=0;i<limit&&game.phase!=='finished';i++){
    if(game.phase==='checkpoint')game.resumeCheckpoint(t);
    if(game.phase==='finished')break;
    const q=game.question;assert.equal(q.questionType,questionType);assert.equal(q.options.length,lanes);
    if(questionType==='basic_knowledge') assert(basicEligible(travel.basic.questions.find(raw=>raw.questionId===q.questionId),scope.level<2?4:scope.level+3,route.routeId,lanes));
    game.select(q.answerIndex,t+1000);t+=game.gateInterval;game.update(t);
   }
   if(mode!=='endless'){assert.equal(game.correct,limit,JSON.stringify([route.routeId,id,lanes,questionType,mode,game.correct,limit]));if(game.phase==='checkpoint')game.resumeCheckpoint(t);assert.equal(game.phase,'finished');}
   assert.equal(game.elapsed,game.correct*game.gateInterval);
   matrix.passed++;matrix.byMode[questionType+":"+mode]=(matrix.byMode[questionType+":"+mode]??0)+1;matrix.byType[questionType]=(matrix.byType[questionType]??0)+1;
  }
 }
 console.log('matrix',JSON.stringify(matrix));
 assert(matrix.passed>0);
});



test('explicit review observes the three-question cooldown and shares the same persistent history',()=>{
 const o=options(),scheduler=new Scheduler(o);
 const first=scheduler.next(o.categories);
 assert(!eligible(o.history,first,{review:true}));
 for(let i=0;i<3;i++)assert(scheduler.next(o.categories));
 // Other semantic restrictions still apply; use a synthetic unrelated recent record to exercise the ID branch.
 const history=structuredClone(o.history);
 history.recent=history.recent.map((r,i)=>({id:'different'+i,prompt:'different'+i,text:'unrelated',answer:'other'+i,answerText:'other'+i}));
 assert(eligible(history,first,{review:true}));
 assert(!eligible(history,first));
 displayed(history,first);
 assert(!eligible(history,first,{review:true}));
});
