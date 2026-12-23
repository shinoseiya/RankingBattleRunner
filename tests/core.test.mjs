import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { config } from '../js/config.js';
import { AudioManager } from '../js/audio-manager.js';
import { Game } from '../js/game-engine.js';
import { activeCategories, prepareMaster, playableEntries } from '../js/ranking-manager.js';
import { questionPool, QuestionGenerator } from '../js/question-generator.js';
import { reviewHtml } from '../js/ui.js';
import { conditionKey, loadStore, recordRun, runSummary } from '../js/storage.js';

const json = async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const raw = await json('../data/social_ranking_master.json');
const master = prepareMaster(raw);
function rng(seed) {
  return () => ((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32);
}

const categories = activeCategories(master,5);
function gameFor(mode='time', group=categories, lanes=5) {
  const events=[];
  const game=new Game({ mode, categories:group, lanes, version:master.version, random:rng(7),
    emit:(event,payload)=>events.push([event,payload]) });
  game.update(1000);
  game.update(4000);
  return {game,events};
}
function cross(game, correct = true, choose = true) {
  const at=game.launchAt+game.nextGate;
  const lane=game.question.answerIndex;
  if (choose) game.select(correct?lane:(lane+1)%game.lanes,at-200);
  game.update(at);
}


const byId = new Map(raw.rankings.map(ranking=>[ranking.id,ranking]));

function verifyQuestion(q,lanes) {
  assert.equal(q.options.length,lanes);
  for (const key of ['entityId','name','shortName']) assert.equal(new Set(q.options.map(option=>option[key])).size,lanes);
  assert.deepEqual(q.options[q.answerIndex],q.answer);
  const reference = byId.get(q.ranking.id);
  assert.equal(reference.enabledByDefault,true);
  assert.equal(reference.verificationStatus,'primary_checked');
  assert.ok(reference.allowedQuestionTypes.includes(q.type));
  assert.ok(reference.maxLaneCountAvailable>=lanes);
  assert.ok(lanes>=(reference.minLaneCountAvailable??3));
  if (q.type==='highest' || q.type==='lowest') {
    assert.equal(q.answer.value,q.type==='highest'?Math.max(...q.options.map(item=>item.value)):Math.min(...q.options.map(item=>item.value)));
    for (const [index,left] of q.options.entries()) {
      assert.ok(Number.isFinite(left.value));
      assert.ok(reference.entries.some(entry=>entry.entityId===left.entityId && entry.value===left.value));
      for (const right of q.options.slice(index+1)) {
        const gap=Math.abs(left.value-right.value);
        assert.ok(gap>q.ranking.roundingWidth);
        assert.ok(gap+1e-9>=Math.max(Math.abs(left.value),Math.abs(right.value))*reference.minComparisonGapRatio);
      }
    }
    if (q.nationalMinimum) {
      assert.equal(reference.allowNationalMinimum,true);
      assert.equal(reference.entries.length,47);
      assert.equal(q.answer.value,Math.min(...reference.entries.map(item=>item.value)));
      assert.match(q.prompt,/全国47都道府県/);
    } else assert.match(q.prompt,/次のうち/);
  } else {
    assert.equal(q.options.filter(option=>option.rank===q.answer.rank).length,1);
    assert.ok(q.answer.rank<=Math.min(config.examRankLimit,reference.maxSpecifiedRank));
    assert.equal(q.ranking.comparisonOnly,false);
    for (const choice of q.options) {
      const optionRanking = byId.get(choice.ranking?.id ?? q.ranking.id);
      const entity = q.type==='reverse' ? q.entity.entityId : choice.entityId;
      const known = optionRanking.entries.find(entry=>entry.entityId===entity);
      assert.ok(Number.isInteger(known?.rank) && known.rank>0 && known.tied!==true);
      assert.equal(choice.rank,known.rank);
      assert.equal(choice.value,known.value);
      assert.equal(optionRanking.entries.filter(entry=>entry.rank===known.rank || entry.value===known.value).length,1);
      assert.equal(optionRanking.enabledByDefault,true);
      assert.ok(optionRanking.allowedQuestionTypes.includes(q.type));
      if (q.type==='reverse') {
        assert.equal(optionRanking.period??optionRanking.year,reference.period??reference.year);
        assert.ok(optionRanking.maxLaneCountAvailable>=lanes);
      }
    }
    if (q.type==='sequence') assert.equal(q.answer.rank,q.step);
    if (q.type==='reverse') assert.match(q.prompt,/次のうち/);
  }
}

test('all master templates and 12,000 draws respect category, lane and format rules',()=>{
  assert.equal(raw.version,'0.3.0');
  assert.equal(raw.rankings.length,106);
  assert.equal(raw.rankings.reduce((n,r)=>n+r.entries.length,0),1403);
  assert.equal(master.categories.flatMap(category=>category.rankings).length,68);
  for (const lanes of [3,4,5]) {
    const active=activeCategories(master,lanes);
    assert.equal(active.length,10);
    const allTypes=new Set();
    for (const [index,category] of active.entries()) {
      const generator = new QuestionGenerator(active,lanes,{random:rng(51+index)});
      const pool = questionPool(category,lanes);
      const available = new Set(pool.map(item=>item.type));
      const encountered = new Set();
      for (const item of pool) {
        if (item.type==='sequence') {
          item.sequence.forEach((answer,index)=>verifyQuestion(generator.materialize({
            ...item,answer,step:index+1,length:item.sequence.length
          }),lanes));
        } else verifyQuestion(generator.materialize(item),lanes);
      }
      for (let i=0;i<400;i++) {
        const questions=generator.next(category,i%4===0?1:3);
        if (i%4===0) assert.equal(questions.length,1);
        for (const q of questions) {
          verifyQuestion(q,lanes);
          encountered.add(q.type);
          allTypes.add(q.type);
          assert.equal(q.ranking.categoryId,category.id);
        }
      }
      assert.deepEqual(encountered,available);
      assert.ok(Math.max(...generator.laneUse)-Math.min(...generator.laneUse)<=1);
      if (category.id==='climate') assert.deepEqual([...available].sort(),['highest','lowest']);
    }
    assert.deepEqual([...allTypes].sort(),['highest','lowest','reverse','sequence','specified_rank']);
  }
});

test('null rank, ties, per-ranking limits, and unapproved data are handled independently',async ()=>{
  const demo=await json('../data/fixtures/synthetic.json');
  assert.equal(demo.categories.length,10);
  const category = raw.categories[0];
  const ranking = raw.rankings[0];
  const entries=[...ranking.entries.map((entry,i)=>({...entry,rank:i===4?null:entry.rank})),
    {...ranking.entries[0],entityId:'tie',name:'同順位',shortName:'同順位',tied:true},
    {entityId:'missing',name:'欠損',shortName:'欠損',rank:98,value:null}];
  const usable=playableEntries({...ranking,entries});
  assert.ok(usable.some(entry=>entry.rank===null));
  assert.ok(!usable.some(entry=>entry.entityId==='missing'));
  const transformed=prepareMaster({...raw,categories:[category],rankings:[
    {...ranking,id:'fixture',verificationStatus:'fixture'},
    {...ranking,id:'no_source',source:{...ranking.source,url:null}},
    {...ranking,id:'disabled',enabledByDefault:false},
    {...ranking,id:'restricted',maxSpecifiedRank:2,minLaneCountAvailable:4,maxLaneCountAvailable:4,entries}
  ]});
  assert.deepEqual(transformed.categories[0].rankings.map(item=>item.id),['restricted']);
  assert.equal(activeCategories(transformed,3).length,0);
  assert.equal(activeCategories(transformed,5).length,0);
  assert.equal(activeCategories(transformed,4).length,1);
  const questions=questionPool(transformed.categories[0],4);
  assert.ok(questions.some(q=>q.type==='highest' && q.options.some(entry=>entry.rank===null)));
  assert.ok(questions.every(q=>['highest','lowest'].includes(q.type)));
  assert.throws(()=>prepareMaster({...raw,rules:{}}));
});

test('rounded precision, known ranks and incomplete nationwide coverage cannot be bypassed',()=>{
  const category=raw.categories[0];
  const model=raw.rankings[0];
  const values=[100,99,80,60,50];
  const shaped=prepareMaster({...raw,categories:[category],rankings:[{
    ...model,id:'rounded',valuePrecision:'published_rounded',roundingWidth:1,rankScope:'全47都道府県',
    allowedQuestionTypes:['highest','lowest','specified_rank','sequence'],allowNationalMinimum:true,maxSpecifiedRank:2,
    entries:model.entries.map((entry,i)=>({...entry,value:values[i],rank:[1,2,4,5,6][i]}))
  }]});
  const pool=questionPool(shaped.categories[0],3);
  assert.ok(pool.some(q=>q.type==='highest'));
  assert.ok(!pool.some(q=>q.nationalMinimum));
  const high=pool.find(q=>q.type==='highest' && q.answer.rank===1);
  assert.deepEqual(high.options.map(e=>e.value),[100,80,60]);
  assert.deepEqual(pool.filter(q=>q.type==='specified_rank').map(q=>q.answer.rank),[1,2]);
  assert.deepEqual(pool.find(q=>q.type==='sequence').sequence.map(e=>e.rank),[1,2]);
});

test('format weights are used directly and unavailable types share no weight',()=>{
  const active=activeCategories(master,5);
  const category=active.find(item=>item.id==='crops');
  const climate=active.find(item=>item.id==='climate');
  const generator=new QuestionGenerator(active,5,{random:rng(756)});
  for (const [group,remaining,length,eligible] of [
    [category,3,5000,['highest','specified_rank','lowest','reverse','sequence']],
    [climate,3,3000,['highest','lowest']],
    [category,1,3000,['highest','specified_rank','lowest','reverse']]
  ]) {
    const counts={};
    const sum=eligible.reduce((weight,type)=>weight+config.questionWeights[type],0);
    for(let i=0;i<length;i++){
      const type=generator.next(group,remaining)[0].type;
      counts[type]=(counts[type]??0)+1;
    }
    assert.deepEqual(Object.keys(counts).sort(),eligible.toSorted());
    for(const type of eligible) assert.ok(Math.abs(counts[type]/length-config.questionWeights[type]/sum)<.035);
  }
});

test('comparison-only review preserves scope shares without fabricated ranks',()=>{
  const category=master.categories.find(item=>item.id==='industry');
  const item=questionPool(category,5).find(q=>q.ranking.id==='industry_mix_saitama');
  const generator = new QuestionGenerator([category],5,{random:rng(17)});
  const question=generator.materialize(item);
  const html=reviewHtml([{question,selected:question.options.find(choice=>choice!==question.answer)}]);
  assert.match(html,/地域内構成比/);
  assert.match(html,/全国シェア/);
  assert.match(html,/掲載値の例/);
  assert.doesNotMatch(html,/null位/);
  assert.ok(question.options.every(entry=>entry.share===null && Number.isFinite(entry.scopeShare)));
});

test('gate outcomes are applied once and a miss uses one regular gate interval',()=>{
  const {game,events}=gameFor();
  game.select(0,4100);
  game.select(4,4200);
  assert.equal(game.selected,4);
  const before=game.question;
  cross(game,false);
  game.update(game.launchAt+config.gateInterval);
  assert.deepEqual([game.correct,game.wrong,game.nextGate],[0,1,2*config.gateInterval]);
  assert.equal(game.question.key,before.key);
  assert.notEqual(game.question.answerIndex,before.answerIndex);
  assert.deepEqual(game.question.options.map(o=>o.entityId).sort(), before.options.map(o=>o.entityId).sort());
  cross(game);
  assert.deepEqual([game.correct,game.wrong,game.elapsed],[1,1,2*config.gateInterval]);
  assert.equal(events.filter(([name])=>name==='correct').length,1);
  assert.equal(events.filter(([name])=>name==='wrong').length,1);
  assert.equal(runSummary(game).total.firstRight,0);
});

test('sequence retry resumes only the current rank and fits every course',()=>{
  const { game }=gameFor('challenge',[categories[0]]);
  const sequence = questionPool(categories[0],5).find(item=>item.type==='sequence');
  game.generator.next=(_,remaining)=>sequence.sequence.slice(0,remaining).map((answer,index)=>
    game.generator.materialize({...sequence,answer,step:index+1,length:Math.min(sequence.sequence.length,remaining)}));
  game.setQuestion();
  cross(game);
  assert.equal(game.question.step,2);
  const rank=game.question.answer.rank;
  const index=game.question.answerIndex;
  cross(game,false);
  assert.equal(game.question.step,2);
  assert.equal(game.question.answer.rank,rank);
  assert.notEqual(game.question.answerIndex,index);
  assert.equal(game.correct,1);
  cross(game); cross(game);
  assert.equal(game.correct,3);
  assert.equal(game.question.step,1);
});

test('full time attack uses the configured interval and added categories add gates',()=>{
  for (const lanes of [3,4,5]) {
    const {game,events}=gameFor('time',categories,lanes);
    for (let i=0;i<50;i++) {
      assert.equal(game.category.id,categories[Math.floor(i/5)].id);
      cross(game);
    }
    game.update(1e6);
    assert.equal(game.phase,'finished');
    assert.equal(game.correct,50);
    assert.equal(game.elapsed,50*config.gateInterval);
    assert.equal(events.filter(([name])=>name==='course').length,9);
  }
  const added = categories.slice(0,2).map(item=>({...item,id:item.id+'-extra'}));
  const {game}=gameFor('time',[...categories,...added]);
  assert.equal(game.total,60);
  for (let i=0;i<5;i++) { cross(game,false); cross(game); }
  while (game.phase==='running') cross(game);
  assert.equal(game.elapsed,65*config.gateInterval);
});

test('challenge and endless finish according to their own conditions',()=>{
  const challenge=gameFor('challenge',[categories[1]]).game;
  for (let i=0;i<20;i++) cross(challenge);
  assert.deepEqual([challenge.phase,challenge.correct,challenge.elapsed],['finished',20,20*config.gateInterval]);
  const endless=gameFor('endless').game;
  const initial=endless.category.id;
  for (let i=0;i<5;i++) cross(endless);
  assert.notEqual(endless.category.id,initial);
  for (let i=0;i<config.lives;i++) cross(endless,false);
  assert.deepEqual([endless.phase,endless.correct,endless.lives,endless.elapsed],['finished',5,0,8*config.gateInterval]);
});

test('pause freezes active time, late input cannot rewrite results, automatic decisions stay unmeasured',()=>{
  const {game}=gameFor();
  game.update(5100);
  assert.ok(game.pause(5200));
  game.update(99999);
  assert.equal(game.elapsed,1200);
  assert.equal(game.attempts.length,0);
  game.resume(100000);
  game.selected=game.question.answerIndex;
  cross(game,true,false);
  assert.equal(game.attempts[0].decision,null);
  assert.equal(game.attempts[0].correct,true);
  const wrong=(game.question.answerIndex+1)%game.lanes;
  game.selected=wrong;
  game.select(game.question.answerIndex,game.launchAt+game.nextGate+2);
  assert.equal(game.attempts[1].correct,false);
  cross(game);
  assert.equal(game.attempts[2].decision,config.gateInterval-200-config.readableAfter);
});

test('storage distinguishes conditions and formats accuracy from attempted gates',()=>{
  const values=new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>values.get(key)??null, setItem:(key,value)=>values.set(key,value)
  }});
  const {game}=gameFor('challenge',[categories[2]]);
  cross(game,false);
  while (game.phase==='running') cross(game);
  const store=loadStore();
  const record=recordRun(store,game,true);
  assert.equal(record.best,21*config.gateInterval);
  assert.equal(record.previous,null);
  const loaded=loadStore().versions[game.version];
  assert.equal(loaded.total.seen,21);
  assert.equal(loaded.total.right,20);
  assert.equal(loaded.total.first,20);
  assert.equal(loaded.total.firstRight,19);
  assert.notEqual(conditionKey(game),conditionKey(gameFor('challenge',[categories[3]]).game));
  assert.notEqual(conditionKey(game),conditionKey(gameFor('challenge',[categories[2]],3).game));
});

test('music and sound effects can be enabled separately and pause suspends audio',()=>{
  const scheduled=[];
  const pitches=[];
  const automation={ setValueAtTime(){},exponentialRampToValueAtTime(){} };
  const connectable={ connect(target){return target;},disconnect(){} };
  class FakeContext {
    currentTime=0;
    destination={};
    state='suspended';
    createOscillator() { return {...connectable,frequency:{},start(at){scheduled.push(at);pitches.push(this.frequency.value);},stop(){}}; }
    createGain() { return {...connectable,gain:{...automation}}; }
    async resume() { this.state='running'; }
    async suspend() { this.state='suspended'; }
  }
  Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:FakeContext});
  const settings={music:false,effects:true,musicVolume:.2,effectsVolume:.4};
  const audio=new AudioManager(settings);
  try {
    audio.unlock();
    audio.startMusic();
    assert.equal(scheduled.length,0);
    audio.sound('correct');
    assert.equal(scheduled.length,2);
    settings.music=true;
    settings.effects=false;
    audio.startMusic();
    assert.ok(scheduled.length>2);
    const notes=scheduled.length;
    audio.sound('wrong');
    assert.equal(scheduled.length,notes);
    const leadPitches=[];
    const indices=[];
    for(let i=0;i<5;i++){
      if(i===0)audio.selectTrack(0);else audio.advanceTrack();
      indices.push(audio.trackIndex);
      assert.equal(audio.loop,null);
      const first=pitches.length;
      audio.startMusic();
      leadPitches.push(pitches[first]);
    }
    assert.deepEqual(indices,[0,1,2,0,1]);
    assert.equal(new Set(leadPitches.slice(0,3)).size,3);
    assert.equal(leadPitches[0],leadPitches[3]);
    assert.equal(leadPitches[1],leadPitches[4]);
    audio.pause();
    assert.equal(audio.loop,null);
    assert.equal(audio.context.state,'suspended');
  } finally {
    audio.stopMusic();
    delete globalThis.AudioContext;
  }
});
