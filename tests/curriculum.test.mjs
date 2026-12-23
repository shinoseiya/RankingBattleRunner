import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {config, studyScopes} from '../js/config.js';
import {buildCurriculum, curriculumUrl, resolveCurriculum, scopeAvailability} from '../js/curriculum.js';
import {masterUrl, prepareMaster} from '../js/ranking-manager.js';
import {QuestionGenerator, questionPool} from '../js/question-generator.js';
import {Game} from '../js/game-engine.js';
import {conditionKey, loadStore, recordRun, saveStore, weakness} from '../js/storage.js';
import {recordsHtml} from '../js/ui.js';

const raw=JSON.parse(await readFile(masterUrl,'utf8'));
const mapping=JSON.parse(await readFile(curriculumUrl,'utf8'));
const master=prepareMaster(raw);
const curriculum=buildCurriculum(master,mapping);
const scopes=[...curriculum.scopes.values()];
const rng=seed=>()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32);
const idSet=category=>new Set(category.rankings.map(item=>item.id));

function assertQuestion(question,category,lanes) {
  assert.equal(question.options.length,lanes);
  assert.equal(new Set(question.options.map(option=>option.entityId)).size,lanes);
  assert.equal(question.options[question.answerIndex].entityId,question.answer.entityId);
  const allowed=idSet(category);
  assert.ok(allowed.has(question.ranking.id));
  assert.equal(question.ranking.enabledByDefault,true);
  assert.equal(question.ranking.verificationStatus,'primary_checked');
  if (['highest','lowest'].includes(question.type)) {
    const values=question.options.map(option=>option.value);
    const answer=question.type==='highest'?Math.max(...values):Math.min(...values);
    assert.equal(answer,question.answer.value);
    assert.equal(values.filter(value=>value===answer).length,1);
  } else {
    assert.ok(question.answer.rank<=Math.min(category.rankCap,question.ranking.maxSpecifiedRank));
    assert.equal(question.options.filter(option=>option.rank===question.answer.rank).length,1);
    if(question.type==='reverse') assert.ok(question.options.every(option=>allowed.has(option.ranking.id)));
  }
}

test('four cumulative scopes and all 12 scope/lane combinations generate unique in-scope questions',()=>{
  assert.equal(studyScopes.length,4);
  assert.equal(raw.rankings.filter(item=>item.examStartGrade).length,0);
  assert.equal([...curriculum.classifications.values()].filter(item=>item===null).length,0);
  for(const lanes of [3,4,5]){
    let previous=new Set();
    for(const [index,scope] of scopes.entries()){
      const available=scopeAvailability(scope,lanes);
      assert.equal(available.categories.length,[4,8,10,10][index]);
      assert.equal(available.total,[20,40,50,50][index]);
      assert.ok([...previous].every(id=>available.rankingIds.has(id)));
      assert.ok(available.rankingIds.size>previous.size);
      previous=available.rankingIds;
      const generator=new QuestionGenerator(available.categories,lanes,{random:rng(19+index+lanes)});
      for(const category of available.categories){
        const pool=questionPool(category,lanes);
        for(const item of pool){
          if(item.sequence) item.sequence.forEach((answer,i)=>assertQuestion(generator.materialize({
            ...item,answer,step:i+1,length:item.sequence.length
          }),category,lanes));
          else assertQuestion(generator.materialize(item),category,lanes);
        }
        for(let i=0;i<80;i++){
          const questions=generator.next(category,i%5===0?1:5);
          if(i%5===0) assert.equal(questions.length,1);
          for(const question of questions) assertQuestion(question,category,lanes);
        }
      }
    }
  }
});

test('formal classification wins; reviewed category fallback and disabled flags remain explicit',()=>{
  const area=raw.rankings.find(item=>item.id==='prefecture_area');
  const climate=raw.rankings.find(item=>item.id==='annual_temp');
  assert.equal(resolveCurriculum(area,mapping).level,0);
  assert.equal(resolveCurriculum(climate,mapping).level,0);
  assert.equal(resolveCurriculum({...area,examStartGrade:6},mapping).level,3);
  assert.equal(resolveCurriculum({...area,examStartGrade:3},mapping),null);
  assert.equal(resolveCurriculum({...climate,id:'unknown'},mapping),null);
  const category={id:'test_transport',name:'テスト交通',order:11};
  const additions=[
    {...area,id:'formal_standard',categoryId:category.id,examStartGrade:5,learningDepth:'standard'},
    {...area,id:'formal_advanced',categoryId:category.id,examStartGrade:6,learningDepth:'advanced'},
    {...area,id:'unclassified',categoryId:category.id},
    {...area,id:'disabled',categoryId:category.id,examStartGrade:5,enabledByDefault:false},
    {...area,id:'unverified',categoryId:category.id,examStartGrade:5,verificationStatus:'secondary_unverified'}
  ];
  const updated=buildCurriculum(prepareMaster({...raw,categories:[...raw.categories,category],rankings:[...raw.rankings,...additions]}),mapping);
  assert.equal(updated.classifications.get('unclassified'),null);
  assert.equal(scopeAvailability(updated.scopes.get('grade4-second'),5).total,40);
  assert.equal(scopeAvailability(updated.scopes.get('grade5'),5).total,55);
  const late=updated.scopes.get('grade5').categories.find(item=>item.id===category.id);
  assert.deepEqual([...idSet(late)],['formal_standard']);
  const after=updated.scopes.get('grade6').categories.find(item=>item.id===category.id);
  assert.deepEqual([...idSet(after)],['formal_standard','formal_advanced']);
  const unavailable=buildCurriculum(prepareMaster({...raw,categories:[category],rankings:[
    {...additions[0],maxLaneCountAvailable:3},additions[3]
  ]}),mapping);
  assert.equal(scopeAvailability(unavailable.scopes.get('grade5'),3).total,5);
  assert.equal(scopeAvailability(unavailable.scopes.get('grade5'),5).total,0);
  assert.deepEqual(scopeAvailability(unavailable.scopes.get('grade5'),5).excluded,[{name:category.name,reason:'5択で使える問題が不足'}]);
});

function makeGame(scope,mode,lanes=3,categoryId) {
  const {categories}=scopeAvailability(scope,lanes);
  const selected=mode==='challenge'?[categoryId?categories.find(c=>c.id===categoryId):categories[0]]:categories;
  const game=new Game({mode,categories:selected,lanes,version:master.version,scopeId:scope.id,curriculumVersion:curriculum.version,random:rng(41)});
  game.update(0);
  game.update(config.countdown);
  return game;
}
function answer(game,correct=true) {
  const deadline=game.launchAt+game.nextGate;
  const lane=game.question.answerIndex;
  game.select(correct?lane:(lane+1)%game.lanes,deadline-1);
  game.update(deadline);
}

test('all three ranking modes use their scoped categories and the same six-second deadline',()=>{
  assert.equal(config.gateInterval,6000);
  assert.equal(config.speed,60);
  for(const scope of scopes) for(const lanes of [3,4,5]) {
    for(const mode of ['time','challenge','endless']){
      const game=makeGame(scope,mode,lanes);
      const size=scopeAvailability(scope,lanes).total;
      assert.equal(game.total,mode==='time'?size:mode==='challenge'?20:Infinity);
      game.update(game.launchAt+config.gateInterval-1);
      assert.equal(game.attempts.length,0);
      const before=game.question;
      answer(game,false);
      assert.equal(game.wrong,1);
      assert.equal(game.correct,0);
      assert.equal(game.question.key,before.key);
      assert.notEqual(game.question.answerIndex,before.answerIndex);
      for(let i=0;i<5;i++){
        assertQuestion(game.question,game.category,lanes);
        answer(game);
      }
      assert.equal(game.elapsed,6*config.gateInterval);
      if(mode==='endless'){
        assert.ok(scope.categories.some(category=>category===game.category));
        assert.equal(game.lives,2);
      }
    }
  }
});

test('graded bests and metadata are separate while ranking history is shared and legacy survives',()=>{
  const legacyKey=JSON.stringify(['challenge',3,['prefectures'],20,3000]);
  const saved={settings:{scopeId:'grade4-second',lanes:5},versions:{'0.3.0':{
    count:1,total:{seen:1,right:1,first:1,firstRight:1,decisionTotal:0,decisionCount:0,last:null},
    categories:{},rankings:{},types:{},bests:{[legacyKey]:60000},streak:1,maxCombo:1
  }}};
  let value=JSON.stringify(saved);
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>value,setItem:(_,data)=>{value=data;}
  }});
  const store=loadStore();
  assert.equal(store.settings.scopeId,'grade4-second');
  assert.equal(store.settings.lanes,5);
  const first=makeGame(scopes[0],'challenge',3,'prefectures');
  assert.equal(first.question.ranking.categoryId,'prefectures');
  answer(first,false);
  const hard=first.misses[0].question.ranking.id;
  while(first.phase==='running') answer(first);
  recordRun(store,first,true);
  const advanced=makeGame(scopes[3],'challenge',3,'prefectures');
  while(advanced.phase==='running') answer(advanced);
  recordRun(store,advanced,true);
  saveStore(store);
  const loaded=loadStore().versions['0.3.0'];
  assert.equal(loaded.bests[legacyKey],60000);
  assert.equal(loaded.bests[conditionKey(first)],21*config.gateInterval);
  assert.equal(loaded.bests[conditionKey(advanced)],20*config.gateInterval);
  assert.notEqual(conditionKey(first),conditionKey({...first,curriculumVersion:'2.0'}));
  assert.notEqual(conditionKey(first),conditionKey({...first,rulesVersion:'3.0'}));
  assert.notEqual(conditionKey(first),conditionKey({...first,total:25}));
  assert.equal(loaded.conditions[conditionKey(first)].lastRun.incorrect,1);
  assert.equal(loaded.conditions[conditionKey(first)].lastRun.accuracy,20/21);
  assert.equal(loaded.conditions[conditionKey(advanced)].lastRun.maxCombo,20);
  assert.ok(weakness(loaded.rankings[hard])>0);
  assert.ok(scopeAvailability(scopes[3],3).rankingIds.has(hard));
  const html=recordsHtml({versions:{'0.3.0':loaded}},'0.3.0',id=>id,id=>id,
    scopes.map(scope=>({id:scope.id,rankingIds:scopeAvailability(scope,3).rankingIds})));
  assert.match(html,/旧仕様/);
  assert.match(html,/未出題/);
  assert.match(html,/小4前期/);
  assert.match(html,/小6/);
});
