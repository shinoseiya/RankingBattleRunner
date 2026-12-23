import { answerInterval, config, difficulty, modes, types } from './config.js';
import { loadMaster } from './ranking-manager.js';
import { loadCurriculum, scopeAvailability } from './curriculum.js';
import { TravelGame, travelTarget } from './travel-game.js';
import { loadTravel, categoriesFor, preflight, newCycle, seededRandom, eligible, displayed, scored, types as questionTypes } from './travel.js';
import { shuffle } from './question-generator.js';
import { Renderer } from './renderer.js';
import { AudioManager } from './audio-manager.js';
import { getVersion, loadStore, recordRun, runSummary, saveStore, weakness } from './storage.js';
import { button, escape, nakamaHtml, recordsHtml, resultHtml, reviewHtml, time } from './ui.js';
import { createNakamaAdapter } from '../integration/adapter.js';

const $ = id => document.getElementById(id);
const store = loadStore();
const audio = new AudioManager(store.settings);
const preview = new Renderer($('preview'));
const renderer = new Renderer($('road'));
const track = $('track');
const settings = store.settings;
let travel, optional, optionalResult, reviewQuestion, master, curriculum, selection, game, feedback, notice, result, finishAt, renderedQuestion, displayedCount, backTo, recordVersion;
let screen = 'menu', lastTime = performance.now(), startNotice = -Infinity, activePointer = null;
let linkedRun = false, starting = false, overlayContent = null;
const nakama = createNakamaAdapter({changed:renderNakama});
const categoryName = id => master?.categories.find(item=>item.id===id)?.name ?? id;
const rankingName = id => master?.catalog.find(item=>item.id===id)?.title ?? travel?.common.knowledgeItems.find(item=>item.knowledgeId===id)?.label ?? id;
const set = (id,value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };

function renderNakama() {
  const panel = $('nakama-panel');
  panel.hidden = screen==='race' || nakama.launch==='standalone';
  if (panel.hidden) return;
  const host = screen==='menu' ? $('menu').querySelector('.menu-content') : $('page');
  if (panel.parentElement!==host) host.append(panel);
  panel.innerHTML = nakamaHtml(nakama);
  const busy = nakama.session==='starting';
  const startButton = host.querySelector('[data-action="start"]');
  if (startButton) startButton.disabled = busy || (nakama.session==='start-error' && selection?.mode!=='endless');
  $('back').disabled = busy;
}

function show(which) {
  screen = which;
  if (which !== 'race') {
    $('overlay').hidden = true;
    $('race').querySelector('.hud').inert = false;
    track.inert = false;
    window.scrollTo(0,0);
  }
  for (const section of ['menu','page','race']) $(section).hidden = section !== which;
  renderNakama();
  if (which === 'menu') $('title').focus?.({preventScroll:true});
}

function page(title, html, back = home) {
  backTo = back;
  set('page-title',title);
  $('page-content').innerHTML = html;
  show('page');
  $('page-title').focus();
}

function home() {
  audio.stopMusic(true);
  game = null;
  show('menu');
}


function defaultScope() {
  return curriculum.scopes.get(settings.scopeId) ?? curriculum.scopes.values().next().value;
}

function defaultLanes() {
  return [3,4,5].includes(settings.lanes) ? settings.lanes : 3;
}

function currentMode() {
  return Object.hasOwn(modes,settings.lastMode)?settings.lastMode:'endless';
}
function currentType() {
  return Object.hasOwn(questionTypes,settings.questionType)?settings.questionType:'ranking';
}
function updateTitleDescription() {
  if(!curriculum)return;
  set('time-description',[modes[currentMode()],defaultScope().label,questionTypes[currentType()]].join(' ／ '));
}
function chooseCourse() {
  if(!travel)return;
  selection={routeId:settings.routeId,lanes:defaultLanes()};
  chooseRoute();
}
function routeMap(route) {
  const points=route.waypointIds.map(id=>travel.checkpoints.get(id)).filter(c=>Number.isFinite(c.longitude)&&Number.isFinite(c.latitude));
  const xs=points.map(p=>p.longitude),ys=points.map(p=>p.latitude);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const scale=Math.min(168/Math.max(.01,maxX-minX),44/Math.max(.01,maxY-minY));
  const xy=points.map(p=>[100+(p.longitude-(minX+maxX)/2)*scale,32-((p.latitude-(minY+maxY)/2)*scale)]);
  const [first,last]=[xy[0],xy.at(-1)];
  return '<svg class="route-map" viewBox="0 0 200 64" role="img" aria-label="'+escape(route.name)+' 模式図"><polyline fill="none" stroke="#8d593e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="'+xy.map(p=>p.join(',')).join(' ')+'"/><circle fill="#385d53" cx="'+first[0]+'" cy="'+first[1]+'" r="4"/><circle fill="#aa473b" cx="'+last[0]+'" cy="'+last[1]+'" r="4"/></svg>';
}
function chooseRoute() {
  page('街道を選ぶ','<p class="muted">五街道の旅を始めよう。模式図の緑が起点、朱が終点。景観はイメージです。</p><div class="pick-grid scope-grid">'+travel.routes.map(r=>
    '<button class="pick" data-route="'+r.routeId+'" aria-pressed="'+(r.routeId===selection.routeId)+'">'+escape(r.name)+routeMap(r)+'<small>'+escape(r.scope)+' / '+r.postCount+'宿'+(r.playableByDefault?'':'・仮景観')+'</small></button>').join('')+'</div>');
}
function playConditions(routeId=settings.routeId,lanes=defaultLanes()) {
  const mode=currentMode(),questionType=currentType(),scope=defaultScope();
  const all=categoriesFor(travel,scope,routeId,questionType,lanes);
  const available=questionType==='ranking'?scopeAvailability(scope,lanes).categories:all.filter(c=>c.questions.length);
  const key=questionType+':'+mode;
  const remembered=settings.categoryChoices?.[key];
  const ids=remembered??(mode==='challenge'?available.slice(0,1):available).map(c=>c.id);
  let categories=available.filter(c=>ids.includes(c.id));
  if(mode==='challenge')categories=categories.slice(0,1);
  const missing=ids.filter(id=>!categories.some(c=>c.id===id));
  const detailCategory=questionType==='basic_knowledge'&&mode==='challenge'?(settings.detailCategory??''):'';
  if(detailCategory) {
    const [domain,category]=detailCategory.split('|');
    categories=categories.filter(c=>c.id===domain).map(c=>({...c,questions:c.questions.filter(q=>q.category===category)}));
  }
  return {routeId,lanes,mode,questionType,scope,all,available,categories,categoryIds:ids,missing,detailCategory,key,
    excluded:all.filter(c=>!available.includes(c))};
}
function chooseDifficulty() {
  const route=travel.routes.find(r=>r.routeId===selection.routeId);
  const context=playConditions(selection.routeId,selection.lanes);
  page('難易度を選んで出発','<p class="muted">'+escape(route.name+' ／ '+modes[context.mode]+' ／ '+context.scope.label+' ／ '+questionTypes[context.questionType])+'</p><div class="pick-grid quick-difficulty">'+[3,4,5].map(lanes=>
    '<button class="pick" data-lanes="'+lanes+'" aria-pressed="'+(selection.lanes===lanes)+'"><span class="lane-icon">'+'<i></i>'.repeat(lanes)+'</span>'+difficulty[lanes]+'<small>'+lanes+'択・'+answerInterval(context.questionType)/1000+'秒</small></button>').join('')+'</div>'+
    (nakama.launch!=='standalone'&&(context.mode==='endless'||travelTarget(context.mode,context.categories)<20)?'<p class="card muted">この設定はなかまひろばの報酬条件（20正答以上）の対象外です。</p>':'')+
    (context.excluded.length?'<p class="muted">候補不足の分野：'+escape(context.excluded.map(c=>c.name).join('、'))+'</p>':'')+
    '<p class="muted">出題区分やモード、学習範囲は設定で変更できます。</p>'+button('course-settings','出題設定を変更'),chooseRoute);
}
function shortage(reason) {
  selection.ready=false;
  page('出題候補が足りません','<p role="alert" class="card">'+escape(reason)+'</p><div class="actions">'+
    button('course-settings','出題設定を変更',true)+button('new-cycle','新しい出題周回')+'</div><p class="muted">周回を変更しても直近の出題制限と旅の記録は維持します。</p>',chooseDifficulty);
}
function setup() {
  if(starting||!selection)return;
  Object.assign(selection,playConditions(selection.routeId,selection.lanes));
  const {scope,routeId,questionType,mode,lanes,categories,missing}=selection;
  if(missing.length) {
    shortage('選択した分野の候補が不足しています。'+missing.map(id=>categoryName(id)).join('、')+'。設定で出題分野を変更してください。');
    return;
  }
  if(!categories.length){shortage('この街道・難易度・学習範囲で選択できる分野がありません。');return;}
  const versionId=questionType==='ranking'?master.version:travel.basic.metadata.masterVersion+'-basic';
  const stats=getVersion(store,versionId);
  const options={travel,categories,lanes,questionType,routeId,journey:store.journey,history:store.history,version:versionId,weakness:id=>settings.weakness?weakness(stats.rankings[id],questionType):0};
  let assessment;
  for(let i=0;i<4;i++){
    selection.seed=Math.floor(Math.random()*4294967296);
    // Endless only needs a viable next gate; finite courses must meet every selected quota.
    if(mode==='endless'){
      const ordered=categories.map(c=>({...options,categories:[c],random:seededRandom(selection.seed)}));
      assessment={ok:ordered.some(o=>preflight(o,1).ok),reason:'現在の出題履歴では新しい問題を生成できません。'};
    } else assessment=preflight({...options,random:seededRandom(selection.seed)},5);
    if(assessment.ok)break;
  }
  selection.ready=assessment.ok;
  if(!assessment.ok){shortage(assessment.reason);return;}
  settings.routeId=routeId;settings.lanes=lanes;saveStore(store);
  const route=travel.routes.find(r=>r.routeId===routeId);
  page('旅に出る','<div class="card"><p>'+escape(route.name+' ／ '+scope.label+' ／ '+questionTypes[questionType]+' ／ '+lanes+'択')+'</p><p>'+escape(modes[mode]+' ／ '+(mode==='endless'?'任意終了':travelTarget(mode,categories)+'正答'))+'</p></div><div class="actions">'+button('start','旅に出る',true)+'</div>',chooseDifficulty);
  void start();
}
function event(name,value) {
  if (name === 'finish') {
    finishAt = performance.now();
    audio.stopMusic(true);
    audio.sound(value?'win':'lose');
    result = recordRun(store,game,Boolean(value));
    if (linkedRun && value) void nakama.finish(game); else if(linkedRun) nakama.abandon();
    return;
  }
  if(name==='stamp') { notice='通行印　'+value.name; audio.advanceTrack(); audio.sound('stamp'); return; }
  if (name === 'count') displayedCount = value;
  if (name === 'start') {
    startNotice = performance.now();
    audio.startMusic();
  }
  if (name === 'correct' || name === 'wrong') {
    feedback = value;
    notice = value.correct ? '✓ 正解！' : '× ミス　正解は '+value.question.answer.shortName;
  }
  if (name === 'combo') notice = '✓ '+value+'問連続正解！';
  audio.sound(name);
}

async function start(practice=false) {
  const pendingSelection = selection;
  if(!pendingSelection.ready||starting) return;
  starting=true;
  const decision = await nakama.start(pendingSelection.mode,travelTarget(pendingSelection.mode,pendingSelection.categories),{practice});
  starting=false;
  if (decision==='blocked' || screen==='race') return;
  linkedRun = decision==='linked';
  optional=null; optionalResult=null;
  audio.selectTrack(store.journey.routes[pendingSelection.routeId]?.next??0);
  const versionId=pendingSelection.questionType==='ranking'?master.version:travel.basic.metadata.masterVersion+'-basic';
  const version=getVersion(store,versionId);
  game = new TravelGame({ ...pendingSelection, travel, history:store.history,journey:store.journey,persist:()=>saveStore(store),version:versionId,scopeId:pendingSelection.scope.id,curriculumVersion:curriculum.version,rulesVersion:'kaido-2.2',random:seededRandom(pendingSelection.seed),
    weakness:id=>settings.weakness ? weakness(version.rankings[id],pendingSelection.questionType) : 0, emit:event });
  if(!game.question) {nakama.abandon();page('出題候補が不足しています','<p>設定を調整するか新しい出題周回を選んでください。</p>',setup);return;}
  game.phaseStart = performance.now();
  feedback = null;
  notice = '';
  result = null;
  finishAt = null;
  displayedCount = null;
  renderedQuestion = null;
  startNotice = -Infinity;
  renderer.lane = null;
  $('life-panel').hidden = true;
  show('race');
  if (document.hidden) pause();
  renderRace(performance.now());
}

function overlay(html) {
  const element = $('overlay');
  if (!html) {
    if (!element.hidden) {
      const hadFocus = element.contains(document.activeElement);
      element.hidden = true;
      $('race').querySelector('.hud').inert = false;
      track.inert = false;
      if (hadFocus) $('pause').focus({preventScroll:true});
    }
    return;
  }
  if (element.hidden || overlayContent !== html) {
    const wasHidden = element.hidden;
    $('overlay-card').innerHTML = html;
    overlayContent = html;
    element.hidden = false;
    $('race').querySelector('.hud').inert = true;
    track.inert = true;
    if (wasHidden) $('overlay-card').querySelector('button')?.focus();
  }
}

function renderRace(now) {
  const g = game;
  const q = g.question;
  const active = g.phase === 'running';
  const elapsed = g.elapsed;
  const ending = g.phase === 'finished';
  const finishAge = ending ? Math.max(0,now-finishAt) : 0;
  const effect = feedback && elapsed+finishAge-feedback.time < (feedback.correct?config.correctEffect:config.wrongEffect) ? feedback : null;
  const anim = g.phase === 'countdown' ? Math.max(0,now-g.phaseStart)*.1 :
    elapsed + finishAge;
  const projectionTime = ending ? elapsed : anim;
  renderer.draw({
    category:g.category.theme ?? g.category.id, routeId:g.routeId, hard:g.hard, lanes:g.lanes, selected:g.selected, time:projectionTime,
    gateTime:ending?0:g.nextGate-elapsed, gateInterval:g.gateInterval,
    options:ending?feedback?.question.options:q.options,
    feedback:effect, runnerTime:anim, finishAge,
    mood:ending?(g.exhausted?'lose':'win'):effect?(effect.correct?'correct':'wrong'):null,
    timeStamp: now
  });
  set('course',travel.routes.find(r=>r.routeId===g.routeId).name+' ／ '+g.category.name);
  set('clock',time(elapsed));
  set('progress',Number.isFinite(g.total)?g.correct+' / '+g.total:g.correct+' 問');
  set('errors',g.wrong);
  set('lives',g.lives);
  set('combo',g.combo>1?g.combo+' COMBO':'');
  const meter = $('course-progress');
  meter.max = Number.isFinite(g.total)?g.total:g.batchQuota;
  meter.value = Number.isFinite(g.total)?g.correct:g.batchCorrect;
  set('format',(g.hard?'宿場難問 ／ ':'')+(g.retrying?'再挑戦 ／ ':'')+(types[q.type]??'基礎知識'));
  $('track').classList.toggle('hard',g.hard);
  set('question-title',q.questionType==='basic_knowledge'?'':q.title);
  set('prompt',q.prompt);
  set('answer-time','あと '+Math.max(0,Math.ceil((g.nextGate-elapsed)/1000))+' 秒');
  $('answer-time').classList.toggle('urgent',g.nextGate-elapsed<=3000);
  const displayContext = q.type==='reverse' ? [q.period] : [
    q.ranking.period ?? (q.ranking.year ? q.ranking.year+'年' : null),
    q.ranking.unit, q.ranking.valuePrecision==='published' ? null : '概数・丸め値'
  ];
  set('detail',[q.detail,...displayContext].filter(Boolean).join('　'));
  set('notice',ending?'':effect?notice:now-startNotice<480?'START':'');
  $('notice').classList.toggle('wrong',Boolean(effect && !effect.correct));
  if (renderedQuestion !== q) {
    renderedQuestion = q;
    $('candidates').classList.toggle('short-options',q.options.every(o=>o.name.length<=10));
    $('candidates').innerHTML = q.options.map((option,lane)=>'<button type="button" data-lane="'+lane+'"><span class="choice-mark" aria-hidden="true"></span><span class="choice-text">'+escape(option.name)+'</span><span class="choice-state" aria-hidden="true">選択中</span></button>').join('');
  }
  [...$('candidates').children].forEach((element,lane)=>element.setAttribute('aria-pressed',String(lane===g.selected)));
  if(g.phase==='checkpoint') {
    const p=g.pendingCheckpoint;
    const content=optional&&!optionalResult?'<p>'+escape(optional.prompt)+'</p><div class="optional-options">'+optional.options.map((o,i)=>button('optional-'+i,o.name)).join('')+'</div>':optionalResult?'<p>'+escape(optionalResult)+'</p>':'';
    overlay('<div class="rest-card'+(optional?' rest-quiz':'')+'"><img class="rest-scene" src="./assets/kaido/rest_at_posttown.webp" width="960" height="640" alt="宿場町の茶屋で旅人がお茶を飲んで休憩しています"><div class="rest-arrival"><div><strong class="stamp-title">'+escape(p.name)+' 到着</strong><p>通行印 '+(p.fresh?'獲得':'取得済み')+'</p></div><span class="stamp-art" style="--sx:'+((p.postNumber-1)%3)*50+'%;--sy:'+((Math.floor((p.postNumber-1)/3))%2)*100+'%"></span></div>'+content+'<div class="actions">'+(!optional&&!optionalResult?button('optional','宿場の小さな謎'):'')+button('continue',g.correct===g.total?'結果へ':'旅を続ける',true)+'</div></div>');
  } else if (g.phase === 'paused') {
    overlay('<strong>ポーズ</strong><div class="actions">'+button('resume','走行を再開',true)+(g.mode==='endless'?button('end','旅を終了'):button('quit','タイトルに戻る'))+'</div>');
  } else if (g.phase === 'countdown') {
    const target = Number.isFinite(g.total)?g.total+'問クリア':'任意終了';
    overlay('<p>'+escape(modes[g.mode]+' ／ '+selection.scope.label+' ／ '+difficulty[g.lanes])+'</p><p>'+escape(g.category.name+' ／ '+target)+'</p><strong>'+ (displayedCount ?? 3) +'</strong>');
  } else if (ending) {
    overlay('<strong>'+ (g.exhausted?'出題候補終了':g.mode==='endless'?'旅の記録':'GOAL!') +'</strong>');
  } else if (active) overlay('');
}

function frame(now) {
  if (screen === 'race' && game) {
    game.update(now);
    renderRace(now);
    if (finishAt !== null && now-finishAt>=config.finishEffect) openResult();
  } else if (screen === 'menu' && now-lastTime > 30) {
    preview.draw({ preview:true, time:now*.4, selected:1.5, gateTime:config.gateInterval*8/15, timeStamp:now });
    lastTime = now;
  }
  requestAnimationFrame(frame);
}

function pause() {
  if (!game?.pause(performance.now())) return;
  activePointer = null;
  audio.pause();
  renderRace(performance.now());
}

function resume() {
  if (!game?.resume(performance.now())) return;
  audio.unlock();
  if (game.phase === 'running') audio.startMusic();
  renderRace(performance.now());
}

function openResult() {
  if (!result) return;
  page(game.exhausted?'未達成・出題候補がなくなりました':game.mode==='endless'?'走行リザルト':'クリアリザルト',
    resultHtml(game,runSummary(game),result,categoryName,nakama.launch!=='standalone')+(game.lastArrival?'<div class="card">通行印　'+escape(game.lastArrival.name)+'</div>':''),home);
}

function records() {
  const versions = Object.keys(store.versions);
  recordVersion ??= master?.version ?? versions.sort().at(-1);
  const coverage = recordVersion==='v01-basic'? [...curriculum.scopes.values()].map(scope=>({id:scope.id,rankingIds:new Set(travel.basic.questions.filter(q=>q.enabledByDefault&&q.eligibleGameSlots.includes('normal_basic_gate')&&q.examStartGrade<=(scope.level<2?4:scope.level+3)).map(q=>q.knowledgeId))})):recordVersion===master?.version || !recordVersion ?
    [...(curriculum?.scopes.values()??[])].map(scope=>({
      id:scope.id, rankingIds:new Set([3,4,5].flatMap(lanes=>[...scopeAvailability(scope,lanes).rankingIds]))
    })) : [];
  page('学習記録',recordsHtml(store,recordVersion,categoryName,rankingName,coverage,master?.version));
}

function playReview() {
  const available=store.history.misses.filter(m=>eligible(store.history,m.question,{review:true}));
  if(!available.length){page('手帳の復習','<p class="card">近接制限を満たす復習問題がまだありません。別の問題を3問以上遊んでから再挑戦できます。</p>',journal);return;}
  const original=available[0].question; const options=shuffle(original.options);
  reviewQuestion={...original,options,answerIndex:options.findIndex(o=>o.entityId===original.answer.entityId)};
  displayed(store.history,reviewQuestion);saveStore(store);
  page('手帳の復習','<div class="card"><p>'+escape(reviewQuestion.title)+'</p><h2>'+escape(reviewQuestion.prompt)+'</h2><div class="optional-options">'+options.map((o,i)=>button('review-answer-'+i,o.name)).join('')+'</div></div>',journal);
}
function referenceKnowledge() {
  const grade=defaultScope().level<2?4:defaultScope().level+3;
  const entries=travel.basic.questions.filter(q=>!q.enabledByDefault&&q.eligibleGameSlots.includes('review')&&q.examStartGrade<=grade&&q.eligibleRouteIds.includes(settings.routeId));
  const route=travel.routes.find(r=>r.routeId===settings.routeId);
  page('街道の参考知識','<p class="muted">'+escape(route?.name??'')+' ／ '+defaultScope().label+'。収録されている復習用の資料です。</p>'+entries.map(q=>{
    const answer=q.options.find(o=>o.optionId===q.correctOptionId);
    return '<details class="card"><summary>'+escape(q.prompt)+'</summary><p><strong>'+escape(answer?.text)+'</strong></p><p>'+escape(q.explanation)+'</p>'+q.sourceIds.map(id=>travel.sources.get(id)).filter(Boolean).map(source=>'<p><a href="'+escape(source.url)+'" target="_blank" rel="noopener noreferrer">'+escape(source.title)+'</a></p>').join('')+'</details>';
  }).join('')+(entries.length?'':'<p>この条件で参照できる資料はありません。</p>'),journal);
}
function journal() {
  const rows=travel.routes.map(r=>{const p=store.journey.routes[r.routeId];const found=r.checkpointIds.filter(id=>store.journey.stamps[travel.checkpoints.get(id).stampId]).length;return '<details class="card"><summary>'+escape(r.name)+'　'+found+' / '+r.postCount+'宿（'+Math.round(found/r.postCount*100)+'%）</summary><p>'+escape(r.scope)+'（模式的な訪問順）</p>'+r.checkpointIds.map((id,i)=>{const c=travel.checkpoints.get(id),stamp=store.journey.stamps[c.stampId];return '<div class="journal-row">'+(stamp?'<span class="stamp-art" style="--sx:'+(i%3)*50+'%;--sy:'+(Math.floor(i/3)%2)*100+'%"></span>':'<span class="stamp-empty">未</span>')+'<div>'+escape(c.name)+'<small>'+escape(c.prefecture)+(stamp?'　'+escape(stamp.date.slice(0,10)):'')+'</small>'+(stamp?'<small>'+c.sources.map(source=>'<a href="'+escape(source.url)+'" target="_blank" rel="noopener noreferrer">'+escape(source.title)+'</a>').join(' ／ ')+'</small>':'')+(store.journey.bonus[c.stampId]?'<small>宿場の謎　✓</small>':'')+'</div></div>';}).join('')+(p?.next>=r.postCount?button('round-'+r.routeId,'街道を再周回'):'')+'</details>';}).join('');
  page('旅の手帳',rows+'<div class="actions">'+button('journal-review','誤答の解説（'+store.history.misses.length+'）',true)+button('play-review','もう一度解く')+button('reference-knowledge','街道の参考知識')+'</div><p class="muted">「江戸宿場データセット」（ROIS-DS人文学オープンデータ共同利用センター作成、DOI:10.20676/00000477、CC BY 4.0）を五街道抽出、区間限定、起終点分類、ゲームID付与の加工により使用。<br><a href="https://codh.rois.ac.jp/historical-gis/edo-post/">出典</a> ／ <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></p>');
}
function help() {
  page('遊び方','<div class="card"><p>問題を読んだら、答えのボタンを直接タップしよう。旅人が選んだ門に自動で移動します。門を通過するまで選び直せます。</p>'+
    '<p>答えをタップ・クリックするだけで選択できます。道路や門もタップできます。スワイプと左右キーで隣のレーン、数字キー1〜5で指定したレーンに移れます。Escでポーズできます。</p>'+
    '<p>ランキングは'+config.gateInterval/1000+'秒、基礎知識は'+config.basicGateInterval/1000+'秒で1問。ミスした問題は選択肢の位置を変えて、正解するまで再出題します。5正答ごとに宿場へ到着し、通行印を獲得します。茶屋で休憩して旅を続けるとBGMが切り替わります。</p></div>'+
    '<h2>出題形式</h2><div class="card"><p>上位・下位比較は選択肢の中で比べます。順位指定は指定の順位を探します。逆引きは対象の順位から指標を探します。連続順位は1位から3位の並びを選びます。</p></div>'+
    '<h2>統計データ</h2><p>統計の年・単位・出典はリザルトの復習画面で確認できます。気候は掲載観測地点の間で比較します。</p>');
}

function openSettings(back=home) {
  if(!travel||!curriculum){page('設定','<p>出題データを読み込み中です。</p>',back);return;}
  const options = [['music','BGM','checkbox'],['musicVolume','BGM音量','range'],['effects','効果音','checkbox'],
    ['effectsVolume','効果音の音量','range'],['weakness','苦手ランキングを優先','checkbox']];
  const conditions=playConditions();
  const {scope,mode,questionType,all,available,categoryIds,detailCategory}=conditions;
  const select=(id,label,values,current)=>'<label>'+escape(label)+'<select data-play-setting="'+id+'">'+values.map(([key,name])=>'<option value="'+escape(key)+'" '+(key===current?'selected':'')+'>'+escape(name)+'</option>').join('')+'</select></label>';
  const domains=all.map(c=>'<label>'+escape(c.name)+(available.includes(c)?'':'（候補不足）')+
    '<input type="'+(mode==='challenge'?'radio':'checkbox')+'" name="settings-category" data-settings-category="'+escape(c.id)+'" '+(categoryIds.includes(c.id)?'checked ':'')+(!available.includes(c)&&!categoryIds.includes(c.id)?'disabled':'')+'></label>').join('');
  const detailOptions=questionType==='basic_knowledge'&&mode==='challenge'?[['','すべて'],...all.filter(c=>categoryIds.includes(c.id)).flatMap(c=>[...new Set(c.questions.map(q=>q.category).filter(Boolean))].map(k=>[c.id+'|'+k,k]))]:null;
  page('設定','<h2>出題設定</h2><div class="card settings play-settings">'+
    select('lastMode','ゲームモード',Object.entries(modes),mode)+
    select('questionType','出題区分',Object.entries(questionTypes),questionType)+
    select('scopeId','学習範囲',[...curriculum.scopes.values()].map(s=>[s.id,s.label+' — '+s.title]),scope.id)+
    '</div><h2>出題分野</h2><div class="card settings">'+domains+
    (detailOptions?select('detailCategory','詳細分野',detailOptions,detailCategory):'')+
    '<p class="muted">現在登録している街道・難易度を基準に候補を表示します。</p></div>'+
    '<div class="actions">'+button('all-categories','分野を初期選択に戻す')+'</div>'+
    '<h2>音・学習</h2><div class="card settings">'+options.map(([key,label,type])=>'<label>'+label+'<input type="'+type+'" data-setting="'+key+'" '+
    (type==='checkbox'?(settings[key]?'checked':''):'min="0" max="1" step=".01" value="'+settings[key]+'"')+'></label>').join('')+
    '</div><p id="save-status" role="status" class="muted">設定は自動保存されます。</p><div class="actions">'+button('settings-done','完了',true)+'</div>',back);
}
document.addEventListener('click',eventObject=>{
  const b = eventObject.target.closest('button');
  if (!b) return;
  const { page:which, lanes, action, lane } = b.dataset;
  if (action==='bbs-return') {
    if (nakama.returnUrl && (!nakama.pending || window.confirm('結果の送信が完了していません。戻ると、なかまひろばに記録されない場合があります。戻りますか？'))) {
      location.assign(nakama.returnUrl);
    }
    return;
  }
  if (nakama.session==='starting'||starting) return;
  if (lane !== undefined && screen === 'race') {
    game.select(Number(lane),performance.now());
    renderRace(performance.now());
    b.blur();
    return;
  }
  if (b.id==='pause') { pause(); return; }
  const handlers = {
    course:chooseCourse, 'course-settings':()=>openSettings(chooseDifficulty), 'settings-done':()=>backTo?.(),
    'all-categories':()=>{const key=currentType()+':'+currentMode();if(settings.categoryChoices)delete settings.categoryChoices[key];settings.detailCategory='';saveStore(store);openSettings(backTo);},
    'new-cycle':()=>{if(confirm('新しい出題周回を開始しますか？')){store.history=newCycle(store.history);saveStore(store);setup();}},
    'journal-review':()=>page('旅の手帳・復習',reviewHtml(store.history.misses),journal), 'play-review':playReview, 'reference-knowledge':referenceKnowledge,
    continue:()=>{optional=null;optionalResult=null;game.resumeCheckpoint(performance.now());if(game.phase==='running')audio.startMusic();},
    optional:()=>{optional=game.optionalQuestion();if(!optional) optionalResult='出題可能な宿場の謎がありません。';},
    end:()=>game.end(performance.now()),
    start:()=>start(), resume, home, again:()=>setup(),
    quit:()=>{ recordRun(store,game,false); nakama.abandon(); home(); },
    'bbs-retry':()=>nakama.retry(),
    'bbs-practice':()=>{
      nakama.continueLocally();
      if ($('page-content').querySelector('[data-action="start"]') && screen==='page') void start(true);
    },
    review:()=>page('間違えた問題の復習',reviewHtml(game.misses),openResult)
  };
  audio.unlock();
  if (action!=='resume') audio.sound('menu');
  if (b.id==='back') backTo?.();
  if (which) ({ help, records, journal, settings:()=>openSettings() })[which]?.();
  if(b.dataset.route){settings.routeId=selection.routeId=b.dataset.route;saveStore(store);chooseDifficulty();}
  if(action?.startsWith('review-answer-')&&reviewQuestion){const q=reviewQuestion;reviewQuestion=null;const selected=q.options[Number(action.slice(14))];if(selected){const correct=selected.entityId===q.answer.entityId;scored(store.history,q,selected,correct);saveStore(store);page(correct?'正解！':'もう一度覚えよう',reviewHtml([{question:q,selected}])+'<div class="actions">'+button('play-review','次の復習',true)+'</div>',journal);}}
  if(action?.startsWith('optional-')&&optional&&!optionalResult){const correct=game.scoreOptional(optional,Number(action.slice(9)));optionalResult=(correct?'✓ 正解！ ':'正解　'+optional.answer.name+'。 ')+optional.explanation;}
  if(action?.startsWith('round-')){const id=action.slice(6);if(confirm('印を保持して新しい街道周回を開始しますか？')){const p=store.journey.routes[id];p.next=0;p.round++;saveStore(store);journal();}}
  if (lanes) {
    settings.lanes=selection.lanes=Number(lanes);
    saveStore(store);
    setup();
  }
  if (action) handlers[action]?.();
});

document.addEventListener('input',eventObject=>{
  const input = eventObject.target;
  const name = input.dataset.setting;
  if (!name) return;
  settings[name] = input.type==='checkbox'?input.checked:Number(input.value);
  if (!saveStore(store)) set('save-status','端末に設定を保存できませんでした。');
  if (input.type==='checkbox') audio.sound('menu');
});

document.addEventListener('change',eventObject=>{
  const input=eventObject.target;
  if (input.id==='record-version') { recordVersion=input.value; records(); return; }
  const field=input.dataset.playSetting;
  if(field){
    settings[field]=input.value;
    if(field==='questionType'||field==='lastMode'||field==='scopeId')settings.detailCategory='';
    saveStore(store);updateTitleDescription();openSettings(backTo);
  } else if(input.dataset.settingsCategory){
    settings.categoryChoices??={};
    settings.categoryChoices[currentType()+':'+currentMode()]=[...document.querySelectorAll('[data-settings-category]:checked')].map(e=>e.dataset.settingsCategory);
    settings.detailCategory='';saveStore(store);openSettings(backTo);
  }
});

track.addEventListener('pointerdown',e=>{
  if (!game || game.phase!=='running' || e.button!==0 || activePointer || e.target.closest('button')) return;
  const rect = $('road').getBoundingClientRect();
  if(e.clientY<rect.top) return;
  const origin = game.selected;
  const lane = renderer.pick(e.clientX-rect.left,e.clientY-rect.top,game.lanes);
  activePointer = {id:e.pointerId,x:e.clientX,origin,lane,swiped:false};
  track.setPointerCapture(e.pointerId);
  // Mouse and stationary touches choose a lane immediately.
  game.select(lane,performance.now());
});
function swipe(e) {
  if (activePointer?.id!==e.pointerId || activePointer.swiped || e.pointerType==='mouse') return;
  const delta = e.clientX-activePointer.x;
  if (Math.abs(delta)<24) return;
  activePointer.swiped = true;
  const lane = Math.max(0,Math.min(game.lanes-1,activePointer.origin+Math.sign(delta)));
  game.select(lane,performance.now());
}
track.addEventListener('pointermove',swipe);
track.addEventListener('pointerup',e=>{ if (activePointer?.id===e.pointerId) { swipe(e); activePointer=null; } });
track.addEventListener('pointercancel',e=>{ if (activePointer?.id===e.pointerId) activePointer=null; });
track.addEventListener('lostpointercapture',e=>{ if (activePointer?.id===e.pointerId) activePointer=null; });
document.addEventListener('keydown',e=>{
  if (screen!=='race'||!game) return;
  if (e.key==='Escape' && !e.repeat) { e.preventDefault(); game.phase==='paused'?resume():pause(); return; }
  if (game.phase!=='running') return;
  let lane = null;
  if (e.key==='ArrowLeft') lane = Math.max(0,game.selected-1);
  if (e.key==='ArrowRight') lane = Math.min(game.lanes-1,game.selected+1);
  if (/^[1-5]$/.test(e.key)) lane = Number(e.key)-1;
  if (lane!==null && lane<game.lanes) { e.preventDefault(); if (!e.repeat) game.select(lane,performance.now()); }
});
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) { pause(); audio.pause(); }
});
window.addEventListener('pagehide',()=>{ pause(); audio.pause(); });

renderNakama();
requestAnimationFrame(frame);
$('course-start').disabled=true;
set('connection','ランキングデータを読み込み中…');
try {
  master = await loadMaster();
  travel = await loadTravel();
  curriculum = await loadCurriculum(master,travel.common);
  updateTitleDescription();
  $('course-start').disabled=false;
  set('connection','データ '+master.version);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./service-worker.js').then(()=>navigator.serviceWorker.ready).then(()=>{
      set('connection','オフラインプレイ対応　／　データ '+master.version);
    }).catch(()=>set('connection','オフラインの準備ができませんでした　／　データ '+master.version));
  }
} catch {
  set('connection','ランキングデータを読み込めませんでした。HTTPで開き、再読み込みしてください。');
}
