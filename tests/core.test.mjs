import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { config } from '../js/config.js';
import { AudioManager } from '../js/audio-manager.js';
import { Game } from '../js/game-engine.js';
import { activeCategories, prepareMaster, playableEntries } from '../js/ranking-manager.js';
import { questionPool, QuestionGenerator } from '../js/question-generator.js';
import { conditionKey, loadStore, recordRun, runSummary } from '../js/storage.js';

const json = async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const data = await json('../data/categories.json');
const raw = { ...data, categories:await Promise.all(data.categories.map(async category=>({
  ...category, rankings:await json('../data/rankings/'+category.file)
}))) };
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

test('all categories have verified questions in 3, 4 and 5 lanes',()=>{
  for (const lanes of [3,4,5]) {
    assert.equal(activeCategories(master,lanes).length,10);
    const reverse = questionPool(categories.find(category=>category.id==='climate'),lanes).filter(row=>row.type==='reverse');
    assert.ok(reverse.length>0);
    for (const category of categories) {
      const generator = new QuestionGenerator(categories,lanes,{random:rng(51)});
      let previous = null;
      const encounters = new Set();
      for (let i=0;i<150;i++) {
        const questions=generator.next(category,3);
        const first=questions[0];
        assert.notEqual(first.key,previous);
        previous=first.key;
        encounters.add(first.type);
        for (const q of questions) {
          assert.equal(q.options.length,lanes);
          assert.equal(new Set(q.options.map(option=>option.entityId)).size,lanes);
          assert.equal(q.options[q.answerIndex].entityId,q.answer.entityId);
          assert.equal(q.options.filter(option=>
            q.type==='highest'?option.value===Math.max(...q.options.map(item=>item.value)):
            q.type==='lowest'?option.value===Math.min(...q.options.map(item=>item.value)):
            option.rank===q.answer.rank).length,1);
          if (q.type==='highest') assert.equal(q.answer.value,Math.max(...q.options.map(item=>item.value)));
          if (q.type==='lowest') assert.equal(q.answer.value,Math.min(...q.options.map(item=>item.value)));
        }
      }
      assert.ok(encounters.has('sequence'));
      if (category.id==='climate') assert.deepEqual([...encounters].sort(),['highest','lowest','reverse','sequence','specified_rank']);
      assert.ok(Math.max(...generator.laneUse)-Math.min(...generator.laneUse)<=1);
    }
  }
});

test('ties, null values, unverified data and bad sources are excluded',async ()=>{
  const category = raw.categories[0];
  const ranking=category.rankings[0];
  const entries=[...ranking.entries,{...ranking.entries[0],entityId:'tie'},
    {entityId:'missing',name:'欠損',shortName:'欠損',rank:98,value:null}];
  const usable=playableEntries({...ranking,entries});
  assert.ok(!usable.some(entry=>['tie','missing',ranking.entries[0].entityId].includes(entry.entityId)));
  const demo=await json('../data/fixtures/synthetic.json');
  assert.equal(demo.categories.length,10);
  const transformed=prepareMaster({categories:[{...category,rankings:[
    {...ranking,verificationStatus:'fixture'},{...ranking,source:{...ranking.source,url:null}},
    {...ranking,entries:ranking.entries.slice(0,4)}]}]});
  assert.equal(activeCategories(transformed,5).length,0);
  assert.equal(activeCategories(transformed,4).length,1);
});

test('gate outcomes are applied once and a miss uses one regular gate interval',()=>{
  const {game,events}=gameFor();
  game.select(0,4100);
  game.select(4,4200);
  assert.equal(game.selected,4);
  const before=game.question;
  cross(game,false);
  game.update(7000);
  assert.deepEqual([game.correct,game.wrong,game.nextGate],[0,1,6000]);
  assert.equal(game.question.key,before.key);
  assert.notEqual(game.question.answerIndex,before.answerIndex);
  assert.deepEqual(game.question.options.map(o=>o.entityId).sort(), before.options.map(o=>o.entityId).sort());
  cross(game);
  assert.deepEqual([game.correct,game.wrong,game.elapsed],[1,1,6000]);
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

test('time attack is exactly 150 seconds and additional enabled categories add gates',()=>{
  for (const lanes of [3,4,5]) {
    const {game,events}=gameFor('time',categories,lanes);
    for (let i=0;i<50;i++) {
      assert.equal(game.category.id,categories[Math.floor(i/5)].id);
      cross(game);
    }
    game.update(1e6);
    assert.equal(game.phase,'finished');
    assert.equal(game.correct,50);
    assert.equal(game.elapsed,150000);
    assert.equal(events.filter(([name])=>name==='course').length,9);
  }
  const added = categories.slice(0,2).map(item=>({...item,id:item.id+'-extra'}));
  const {game}=gameFor('time',[...categories,...added]);
  assert.equal(game.total,60);
  for (let i=0;i<5;i++) { cross(game,false); cross(game); }
  while (game.phase==='running') cross(game);
  assert.equal(game.elapsed,195000);
});

test('challenge and endless finish according to their own conditions',()=>{
  const challenge=gameFor('challenge',[categories[1]]).game;
  for (let i=0;i<20;i++) cross(challenge);
  assert.deepEqual([challenge.phase,challenge.correct,challenge.elapsed],['finished',20,60000]);
  const endless=gameFor('endless').game;
  const initial=endless.category.id;
  for (let i=0;i<5;i++) cross(endless);
  assert.notEqual(endless.category.id,initial);
  for (let i=0;i<config.lives;i++) cross(endless,false);
  assert.deepEqual([endless.phase,endless.correct,endless.lives,endless.elapsed],['finished',5,0,24000]);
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
  assert.equal(record.best,63000);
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
  const automation={ setValueAtTime(){},exponentialRampToValueAtTime(){} };
  const connectable={ connect(target){return target;},disconnect(){} };
  class FakeContext {
    currentTime=0;
    destination={};
    state='suspended';
    createOscillator() { return {...connectable,frequency:{},start(at){scheduled.push(at);},stop(){}}; }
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
    audio.pause();
    assert.equal(audio.loop,null);
    assert.equal(audio.context.state,'suspended');
  } finally {
    audio.stopMusic();
    delete globalThis.AudioContext;
  }
});
