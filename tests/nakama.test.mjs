import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Game,courseTarget} from '../js/game-engine.js';
import {config} from '../js/config.js';
import {buildCurriculum,curriculumUrl,scopeAvailability} from '../js/curriculum.js';
import {masterUrl,prepareMaster} from '../js/ranking-manager.js';
import {loadStore,recordRun} from '../js/storage.js';
import {nakamaHtml,reviewHtml} from '../js/ui.js';
import {bbsOrigin,completionPayload,createNakamaAdapter,gameCode,gameVersion} from '../integration/adapter.js';
import {NakamaGame} from '../integration/nakama-sdk.js';

const published = 'https://shinoseiya.github.io/RankingBattleRunner/';
const sessionId = 'a'.repeat(48);
const ticket = 'b'.repeat(64);
const token = 'c'.repeat(64);
const raw = JSON.parse(await readFile(masterUrl,'utf8'));
const master = prepareMaster(raw);
const curriculum = buildCurriculum(master,JSON.parse(await readFile(curriculumUrl,'utf8')));
const accepted = {ok:true,criteria_met:true,reward_eligible:true,mission:{completed:2,required:3},
  reward:{unlocked:true,newly_unlocked:true,count:1}};
const json = (result,status=200)=>new Response(JSON.stringify(result),{status});

function browser(t,{linked=true,origin=bbsOrigin,answer}={}) {
  const hash = new URLSearchParams({bbs:origin,session_id:sessionId,ticket,game_id:'8',
    game_version:gameVersion,game_code:gameCode,protocol_version:'1'});
  const location = {href:published+(linked?'#'+hash:''),origin:new URL(published).origin};
  const calls = [];
  const values = new Map();
  const replacements = {
    location, history:{state:null,replaceState(_,__,destination){ location.href = new URL(destination,location.href).href; }},
    localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)},
    fetch:async(url,options)=>{
      const action=new URL(url).pathname.split('/').at(-1);
      const request={action,url,options,payload:JSON.parse(options.body)};
      calls.push(request);
      return answer ? answer(request) : json(action==='start'?{token}:accepted);
    }
  };
  for (const [key,value] of Object.entries(replacements)) {
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
    t.after(()=>{if(before)Object.defineProperty(globalThis,key,before);else delete globalThis[key];});
  }
  return {location,calls,values};
}

function run(scopeId,mode,lanes=3) {
  let seed=103;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32);
  const {categories}=scopeAvailability(curriculum.scopes.get(scopeId),lanes);
  return new Game({mode,lanes,categories:mode==='challenge'?[categories[0]]:categories,scopeId,
    version:master.version,curriculumVersion:curriculum.version,random});
}

function answer(game,correct=true) {
  const deadline=game.launchAt+game.nextGate;
  const lane=game.question.answerIndex;
  game.select(correct?lane:(lane+1)%game.lanes,deadline-1);
  game.update(deadline);
}

function begin(game) {
  game.update(1000);
  game.update(1000+config.countdown);
}

test('the registration file and unmodified v1 SDK match the adapter',async()=>{
  const binary=await readFile(new URL('../integration/nakama-sdk.js',import.meta.url));
  assert.equal(createHash('sha256').update(binary).digest('hex'),'269eeab64de490bc802639a7f17fd6e1cde3bc4308e52b287ac5690e0362b358');
  const definition=await readFile(new URL('../integration/game.json',import.meta.url),'utf8');
  assert.ok(Buffer.byteLength(definition)<=32768);
  const game=JSON.parse(definition);
  assert.deepEqual([game.code,game.game_version,game.sdk_version,game.launch_url],[gameCode,gameVersion,NakamaGame.version,published]);
  assert.deepEqual(game.criteria,{min_questions:20,min_seconds:10,min_correct:20,min_completed_units:20,
    require_full_course:true,allowed_modes:['time-attack','category-challenge']});
});

test('ordinary play sends nothing and an invalid return origin never gets used',async t=>{
  await t.test('standalone',async tt=>{
    const env=browser(tt,{linked:false});
    const linked=createNakamaAdapter();
    assert.equal(linked.launch,'standalone');
    assert.equal(await linked.start('time',20),'local');
    linked.finish(run('grade4-first','time'));
    assert.equal(env.calls.length,0);
    assert.doesNotMatch(nakamaHtml(linked),/なかまひろばに戻る/);
  });
  await t.test('invalid',async tt=>{
    const env=browser(tt,{origin:'https://example.org'});
    const linked=createNakamaAdapter();
    assert.equal(env.location.href,published);
    assert.equal(linked.launch,'invalid');
    assert.equal(linked.returnUrl,bbsOrigin+'/');
    assert.equal(await linked.start('time',20),'blocked');
    assert.match(nakamaHtml(linked),/連携情報が無効/);
    linked.continueLocally();
    assert.equal(await linked.start('time',20),'local');
    assert.equal(env.calls.length,0);
  });
});

test('20, 40, and 50 gate courses plus category challenge report only after local records are saved',async t=>{
  for(const [scope,mode,target] of [['grade4-first','time',20],['grade4-second','time',40],
    ['grade6','time',50],['grade4-second','challenge',20]]) await t.test(scope+' '+mode,async tt=>{
    const game=run(scope,mode,5);
    const env=browser(tt,{answer(request){
      if (request.action==='start') return json({token});
      const saved=loadStore().versions[master.version];
      assert.equal(saved.count,1);
      assert.equal(saved.total.seen,game.attempts.length);
      return json(accepted);
    }});
    const link=createNakamaAdapter();
    assert.equal(await link.start(mode,courseTarget(mode,game.categories.length)),'linked');
    assert.equal(env.location.href,published);
    assert.equal(game.elapsed,0);
    assert.equal(env.calls[0].options.headers.Authorization,'Bearer '+ticket);
    begin(game);
    game.select(game.selected,game.launchAt+50);
    assert.equal(game.attempts.length,0);
    assert.ok(game.pause(game.launchAt+150));
    game.update(game.launchAt+600000);
    assert.equal(game.elapsed,150);
    assert.ok(game.resume(game.launchAt+600000));
    answer(game,false);
    while(game.phase==='running') answer(game);
    assert.equal(game.correct,target);
    assert.equal(game.wrong,1);
    const sequences=game.attempts.filter(attempt=>attempt.type==='sequence'&&attempt.correct).length;
    if(mode==='time' && target>=40) assert.ok(sequences>0);
    recordRun(loadStore(),game,true);
    await link.finish(game);
    assert.equal(link.reportState,'sent');
    const call=env.calls[1];
    assert.equal(call.options.headers.Authorization,'Bearer '+token);
    const result=call.payload;
    assert.deepEqual([result.mode,result.difficulty,result.correct_count,result.incorrect_count,result.question_count,result.score],
      [mode==='time'?'time-attack':'category-challenge','level-5',target,1,target+1,0]);
    assert.equal(result.session_id,sessionId);
    assert.equal(result.duration_seconds,(target+1)*config.gateInterval/1000);
    assert.deepEqual(result.metadata,{
      completed_units:target,target_units:target,course_completed:true,study_scope:scope,
      ...(mode==='challenge'?{category_id:game.categories[0].id}:{}),
      record_time_ms:(target+1)*config.gateInterval,first_correct_count:target-1,retry_count:1,
      master_version:master.version,curriculum_version:curriculum.version,score_type:'none'
    });
    await link.finish(game);
    assert.equal(await link.start(mode,target),'local');
    assert.equal(env.calls.length,2);
    assert.equal(link.returnUrl,bbsOrigin+'/');
    assert.match(nakamaHtml(link),/今日のチャレンジ 2／3/);
    assert.match(nakamaHtml(link),/限定スタンプ 今回解禁/);
    assert.match(nakamaHtml(link)+reviewHtml(game.misses),/なかまひろばに戻る/);
    assert.ok([...env.values.values()].every(value=>![ticket,token,sessionId].some(secret=>value.includes(secret))));
  });
});

test('endless leaves the start ticket available, and interrupted 40/50 courses cannot submit',async t=>{
  for(const scope of ['grade4-second','grade6']) await t.test(scope,async tt=>{
    const env=browser(tt);
    const link=createNakamaAdapter();
    const endless=run(scope,'endless');
    assert.equal(await link.start('endless',Infinity),'local');
    begin(endless);
    for(let i=0;i<3;i++) answer(endless,false);
    assert.equal(endless.phase,'finished');
    await link.finish(endless);
    assert.equal(env.calls.length,0);
    assert.equal(link.session,'ready');
    assert.match(nakamaHtml(link),/なかまひろばに戻る/);
    const game=run(scope,'time');
    assert.equal(await link.start('time',game.total),'linked');
    begin(game);
    for(let i=0;i<20;i++) answer(game);
    assert.equal(game.phase,'running');
    assert.equal(completionPayload(game,game.total),null);
    recordRun(loadStore(),game,false);
    link.abandon();
    await link.finish(game);
    assert.equal(env.calls.length,1);
    assert.equal(await link.start('time',game.total),'local');
    assert.equal(link.returnUrl,bbsOrigin+'/');
  });
});

test('start is guarded; a transient submission failure resends the same bytes; test receipts are identified',async t=>{
  let resend=0;
  let resolveBegin;
  const env=browser(t,{answer(request){
    if(request.action==='start') return new Promise(resolve=>{resolveBegin=()=>resolve(json({token,test:true}));});
    if(resend++===0) return json({error:'server'},503);
    return json({...accepted,test:true,reward_eligible:false});
  }});
  const link=createNakamaAdapter();
  const game=run('grade4-first','time');
  const starting=link.start('time',game.total);
  assert.equal(link.session,'starting');
  assert.equal(await link.start('time',game.total),'blocked');
  resolveBegin();
  assert.equal(await starting,'linked');
  begin(game);
  while(game.phase==='running') answer(game);
  await link.finish(game);
  assert.equal(link.reportState,'retryable');
  assert.equal(link.pending,true);
  const snapshot=env.calls[1].options.body;
  game.elapsed+=999;
  await Promise.all([link.retry(),link.retry()]);
  assert.equal(env.calls.length,3);
  assert.equal(env.calls[2].options.body,snapshot);
  assert.equal(link.pending,false);
  assert.match(nakamaHtml(link),/テストプレイです。なかまひろばの学習記録と報酬は付与されません/);
  assert.match(nakamaHtml(link),/報酬 対象外/);
});

test('a failed start requires reopening or an explicit local fallback; terminal receipts cannot retry',async t=>{
  for(const failure of ['start','finish']) await t.test(failure,async tt=>{
    const env=browser(tt,{answer(request){
      return request.action==='start'&&failure==='finish'?json({token}):json({error:'expired'},410);
    }});
    const link=createNakamaAdapter();
    const game=run('grade4-first','time');
    const start=await link.start('time',game.total);
    if(failure==='start'){
      assert.equal(start,'blocked');
      assert.equal(await link.start('time',game.total),'blocked');
      assert.match(nakamaHtml(link),/報酬対象外で通常プレイ/);
      link.continueLocally();
      assert.equal(await link.start('time',game.total),'local');
    } else {
      assert.equal(start,'linked');
      begin(game);
      while(game.phase==='running') answer(game);
      await link.finish(game);
      assert.equal(link.reportState,'expired');
      assert.equal(link.pending,false);
      await link.retry();
      assert.equal(env.calls.length,2);
    }
    assert.equal(link.returnUrl,bbsOrigin+'/');
    assert.match(nakamaHtml(link),/なかまひろばに戻る/);
  });
});
