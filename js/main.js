import { config, difficulty, modes, types } from './config.js';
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
let linkedRun = false;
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

function updateTitleDescription() {
  const scope = defaultScope();
  const eligible = scopeAvailability(scope,defaultLanes());
  set('time-description',scope.label+'・分野ごとに5正答');
}


function chooseScope(mode) {
  if (!travel) return;
  selection={mode,scope:defaultScope(),lanes:defaultLanes(),routeId:settings.routeId,questionType:settings.questionType};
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
function chooseType() {
  page('出題区分', '<p class="muted">街道に関係なく全国の知識を学べます。</p><div class="pick-grid">'+Object.entries(questionTypes).map(([id,name])=>
    '<button class="pick" data-question-type="'+id+'" aria-pressed="'+(id===selection.questionType)+'">'+name+'</button>').join('')+'</div>',chooseRoute);
}
function chooseLearning() {
  const {mode,lanes,routeId,questionType}=selection;
  page(modes[mode]+' ／ 学習範囲','<p class="muted">中学受験向けの学習範囲の目安です。学校や塾によって異なります。</p><div class="pick-grid scope-grid">'+
    [...curriculum.scopes.values()].map(scope=>{
      const categories=categoriesFor(travel,scope,routeId,questionType,lanes);
      const shown=questionType==='ranking'?scopeAvailability(scope,lanes).categories:categories.filter(c=>c.questions.length);
      const n=questionType==='ranking'?scopeAvailability(scope,lanes).rankingIds.size:shown.reduce((sum,c)=>sum+c.questions.length,0);
      return '<button class="pick" data-scope="'+scope.id+'" aria-pressed="'+(scope.id===selection.scope.id)+'">'+escape(scope.label+' — '+scope.title)+'<small>'+shown.length+'分野・'+shown.length*5+'問 ／ '+n+(questionType==='ranking'?'指標':'候補')+'</small><small>'+escape(shown.map(c=>c.name).join('、'))+'</small></button>';
    }).join('')+'</div>',chooseType);
}
function chooseDifficulty() {
  const {scope,lanes:selected}=selection;
  page('難易度を選ぶ','<p class="muted">'+escape(scope.label)+'</p><div class="pick-grid">'+[3,4,5].map(lanes=>
    '<button class="pick" data-lanes="'+lanes+'" aria-pressed="'+(selected===lanes)+'"><span class="lane-icon">'+'<i></i>'.repeat(lanes)+'</span>'+difficulty[lanes]+'<small>'+lanes+'レーン ／ '+lanes+'択</small></button>').join('')+'</div>',chooseLearning);
}
function chooseCategory() {
  const {scope,routeId,questionType,lanes,mode}=selection;
  const all=categoriesFor(travel,scope,routeId,questionType,lanes);
  const available=questionType==='ranking'?scopeAvailability(scope,lanes).categories:all.filter(c=>c.questions.length);
  selection.available=available;
  selection.excluded=all.filter(c=>!available.includes(c));
  const remembered=settings.categoryChoices?.[questionType+':'+mode];
  const suggested={nakasendo:['地理','歴史'],koshu:['地理'],nikko:['歴史'],oshu:['地理','歴史','公民']}[routeId];
  selection.categoryIds=available.map(c=>c.id).filter(id=>remembered?remembered.includes(id):questionType==='ranking'||!suggested||suggested.includes(id));
  if(!selection.categoryIds.length) selection.categoryIds=available.map(c=>c.id);
  if(mode==='challenge') selection.categoryIds=selection.categoryIds.slice(0,1);
  const inputType=mode==='challenge'?'radio':'checkbox';
  page('出題分野を選ぶ','<div class="card settings">'+all.map(c=>'<label>'+escape(c.name)+(available.includes(c)?'':'（出題候補不足）')+
    '<input type="'+inputType+'" name="category-choice" data-category-id="'+escape(c.id)+'" '+(selection.categoryIds.includes(c.id)?'checked ':'')+(available.includes(c)?'':'disabled')+'></label>').join('')+
    '</div>'+(questionType==='basic_knowledge'&&mode==='challenge'?'<label>詳細分野（任意） <select id="detail-category"><option value="">すべて</option>'+all.flatMap(c=>[...new Set(c.questions.map(q=>q.category).filter(Boolean))].map(k=>'<option value="'+escape(c.id+'|'+k)+'">'+escape(c.id+'：'+k)+'</option>')).join('')+'</select></label>':'')+'<p class="muted">タイムアタックは1分野につき5正答。分野別は5正答。エンドレスはいつでも終了できます。</p><div class="actions">'+button('prepare','確認へ',true)+'</div>',chooseDifficulty);
}
function setup() {
  const ids=[...document.querySelectorAll('[data-category-id]:checked')].map(e=>e.dataset.categoryId);
  if(ids.length) selection.categoryIds=ids;
  else if(document.querySelector('[data-category-id]')) selection.categoryIds=[];
  selection.categories=selection.available.filter(c=>selection.categoryIds.includes(c.id));
  const detail=$('detail-category');
  if(detail) selection.detailCategory=detail.value;
  else if(selection.questionType!=='basic_knowledge'||selection.mode!=='challenge') selection.detailCategory='';
  if(selection.detailCategory){const [domain,category]=selection.detailCategory.split('|');if(selection.categories.some(c=>c.id===domain))selection.categories=selection.categories.map(c=>({...c,questions:c.questions.filter(q=>q.category===category)}));else{page('詳細分野を確認','<p>指定した分野に属する詳細分野を選んでください。</p>',chooseCategory);return;}}
  const {scope,routeId,questionType,mode,lanes,categories}=selection;
  if(!categories.length) {page('出題分野が不足しています','<div class="card">適格な分野を選択してください。</div>',chooseCategory);return;}
  const versionId=questionType==='ranking'?master.version:travel.basic.metadata.masterVersion+'-basic';
  const stats=getVersion(store,versionId);
  const options={travel,categories,lanes,questionType,routeId,journey:store.journey,history:store.history,version:versionId,weakness:id=>settings.weakness?weakness(stats.rankings[id]):0};
  let assessment;
  for(let i=0;i<4;i++){
    selection.seed=Math.floor(Math.random()*4294967296);
    assessment=preflight({...options,random:seededRandom(selection.seed)},mode==='endless'?1:5);
    if(assessment.ok) break;
  }
  selection.ready=assessment.ok;
  const route=travel.routes.find(r=>r.routeId===routeId);
  settings.routeId=routeId;settings.questionType=questionType;settings.lastMode=mode;settings.categoryChoices??={};settings.categoryChoices[questionType+':'+mode]=selection.categoryIds;saveStore(store);
  page('旅の準備','<div class="card"><p>'+escape(route.name+' ／ '+scope.label+' ／ '+questionTypes[questionType]+' ／ '+lanes+'択')+'</p><p>'+escape(modes[mode]+' ／ '+(mode==='endless'?'任意終了':travelTarget(mode,categories)+'正答'))+'</p><p>'+escape(categories.map(c=>c.name).join('、'))+'</p></div>'+
    (nakama.launch!=='standalone'&&(mode==='endless'||travelTarget(mode,categories)<20)?'<p class="card">なかまひろばの現行報酬条件は20正答以上です。このコースでは報酬条件を満たしません。</p>':'')+
    (selection.excluded.length?'<p class="card">候補不足の分野　'+escape(selection.excluded.map(c=>c.name).join('、'))+'</p>':'')+
    (assessment.ok?'<div class="actions">'+button('start','旅に出る',true)+'</div>':'<p role="alert" class="card">'+escape(assessment.reason)+'</p>')+
    '<div class="actions">'+button('new-cycle','新しい出題周回')+'</div><p class="muted">周回を変更しても直近の出題制限と旅の記録は維持します。</p>',chooseCategory);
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
  if(name==='stamp') { notice='通行印　'+value.name; audio.sound('stamp'); return; }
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
  if(!pendingSelection.ready) return;
  const decision = await nakama.start(pendingSelection.mode,travelTarget(pendingSelection.mode,pendingSelection.categories),{practice});
  if (decision==='blocked' || screen==='race') return;
  linkedRun = decision==='linked';
  optional=null; optionalResult=null;
  const versionId=pendingSelection.questionType==='ranking'?master.version:travel.basic.metadata.masterVersion+'-basic';
  const version=getVersion(store,versionId);
  game = new TravelGame({ ...pendingSelection, travel, history:store.history,journey:store.journey,persist:()=>saveStore(store),version:versionId,scopeId:pendingSelection.scope.id,curriculumVersion:curriculum.version,rulesVersion:'kaido-2.0',random:seededRandom(pendingSelection.seed),
    weakness:id=>settings.weakness ? weakness(version.rankings[id]) : 0, emit:event });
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
  if (element.hidden || $('overlay-card').innerHTML !== html) {
    const wasHidden = element.hidden;
    $('overlay-card').innerHTML = html;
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
    category:g.category.theme ?? g.category.id, routeId:g.routeId, hard:g.hard, numbered:true, lanes:g.lanes, selected:g.selected, time:projectionTime,
    gateTime:ending?0:g.nextGate-elapsed,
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
  set('format',(g.hard?'宿場難問 ／ ':'')+(types[q.type]??'基礎知識'));
  $('track').classList.toggle('hard',g.hard);
  set('question-title',q.questionType==='basic_knowledge'?'':q.title);
  set('prompt',q.prompt);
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
    $('candidates').innerHTML = q.options.map((option,lane)=>'<button type="button" data-lane="'+lane+'"><b>'+String(lane+1)+'</b> '+escape(option.name)+'</button>').join('');
  }
  [...$('candidates').children].forEach((element,lane)=>element.setAttribute('aria-pressed',String(lane===g.selected)));
  if(g.phase==='checkpoint') {
    audio.stopMusic();
    const p=g.pendingCheckpoint;
    const content=optional&&!optionalResult?'<p>'+escape(optional.prompt)+'</p><div class="optional-options">'+optional.options.map((o,i)=>button('optional-'+i,o.name)).join('')+'</div>':optionalResult?'<p>'+escape(optionalResult)+'</p>':'';
    overlay('<span class="stamp-art" style="--sx:'+((p.postNumber-1)%3)*50+'%;--sy:'+((Math.floor((p.postNumber-1)/3))%2)*100+'%"></span><strong class="stamp-title">'+escape(p.name)+' 到着</strong><p>通行印 '+(p.fresh?'獲得':'取得済み')+'</p>'+content+'<div class="actions">'+(!optional&&!optionalResult?button('optional','宿場の小さな謎'):'')+button('continue',g.correct===g.total?'結果へ':'旅を続ける',true)+'</div>');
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
  page('遊び方','<div class="card"><p>上の問題を読み、正しい答えのゲートがあるレーンに移ろう。ゲートを通過した瞬間に判定されます。</p>'+
    '<p>道路・ゲートをタップまたはクリック。スワイプと左右キーで隣のレーン、数字キー1〜5で指定したレーンに移れます。Escでポーズできます。</p>'+
    '<p>ゲートは'+config.gateInterval/1000+'秒ごと。ミスすると答えが表示され、次は別の問題が来ます。5正答ごとに宿場へ到着し通行印を獲得します。</p></div>'+
    '<h2>出題形式</h2><div class="card"><p>上位・下位比較は選択肢の中で比べます。順位指定は指定の順位を探します。逆引きは対象の順位から指標を探します。連続順位は1位から3位の並びを選びます。</p></div>'+
    '<h2>統計データ</h2><p>統計の年・単位・出典はリザルトの復習画面で確認できます。気候は掲載観測地点の間で比較します。</p>');
}

function openSettings() {
  const options = [['music','BGM','checkbox'],['musicVolume','BGM音量','range'],['effects','効果音','checkbox'],
    ['effectsVolume','効果音の音量','range'],['weakness','苦手ランキングを優先','checkbox']];
  page('設定','<div class="card settings">'+options.map(([key,label,type])=>'<label>'+label+'<input type="'+type+'" data-setting="'+key+'" '+
    (type==='checkbox'?(settings[key]?'checked':''):'min="0" max="1" step=".01" value="'+settings[key]+'"')+'></label>').join('')+
    '</div><p id="save-status" role="status" class="muted"></p>');
}

document.addEventListener('click',eventObject=>{
  const b = eventObject.target.closest('button');
  if (!b) return;
  const { mode, page:which, lanes, category, scope, action, lane } = b.dataset;
  if (action==='bbs-return') {
    if (nakama.returnUrl && (!nakama.pending || window.confirm('結果の送信が完了していません。戻ると、なかまひろばに記録されない場合があります。戻りますか？'))) {
      location.assign(nakama.returnUrl);
    }
    return;
  }
  if (nakama.session==='starting') return;
  if (lane !== undefined && screen === 'race') {
    game.select(Number(lane),performance.now());
    b.blur();
    return;
  }
  if (b.id==='pause') { pause(); return; }
  const handlers = {
    prepare:setup, 'new-cycle':()=>{if(confirm('新しい出題周回を開始しますか？')){store.history=newCycle(store.history);saveStore(store);setup();}},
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
  if (mode) chooseScope(mode);
  if (which) ({ help, records, journal, settings:openSettings })[which]?.();
  if(b.dataset.route){if(selection.routeId!==b.dataset.route)selection.questionType=b.dataset.route==='tokaido'?'ranking':'basic_knowledge';selection.routeId=b.dataset.route;chooseType();}
  if(b.dataset.questionType){selection.questionType=b.dataset.questionType;chooseLearning();}
  if(action?.startsWith('review-answer-')&&reviewQuestion){const q=reviewQuestion;reviewQuestion=null;const selected=q.options[Number(action.slice(14))];if(selected){const correct=selected.entityId===q.answer.entityId;scored(store.history,q,selected,correct);saveStore(store);page(correct?'正解！':'もう一度覚えよう',reviewHtml([{question:q,selected}])+'<div class="actions">'+button('play-review','次の復習',true)+'</div>',journal);}}
  if(action?.startsWith('optional-')&&optional&&!optionalResult){const correct=game.scoreOptional(optional,Number(action.slice(9)));optionalResult=(correct?'✓ 正解！ ':'正解　'+optional.answer.name+'。 ')+optional.explanation;}
  if(action?.startsWith('round-')){const id=action.slice(6);if(confirm('印を保持して新しい街道周回を開始しますか？')){const p=store.journey.routes[id];p.next=0;p.round++;saveStore(store);journal();}}
  if (scope) {
    selection.scope=curriculum.scopes.get(scope);
    settings.scopeId=scope;
    saveStore(store);
    updateTitleDescription();
    chooseDifficulty();
  }
  if (lanes) {
    settings.lanes=selection.lanes=Number(lanes);
    saveStore(store);
    updateTitleDescription();
    chooseCategory();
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
  if (eventObject.target.id==='record-version') { recordVersion=eventObject.target.value; records(); }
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
document.querySelectorAll('[data-mode]').forEach(b=>b.disabled=true);
set('connection','ランキングデータを読み込み中…');
try {
  master = await loadMaster();
  travel = await loadTravel();
  curriculum = await loadCurriculum(master,travel.common);
  updateTitleDescription();
  document.querySelectorAll('[data-mode]').forEach(b=>b.disabled=false);
  set('connection','データ '+master.version);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./service-worker.js').then(()=>navigator.serviceWorker.ready).then(()=>{
      set('connection','オフラインプレイ対応　／　データ '+master.version);
    }).catch(()=>set('connection','オフラインの準備ができませんでした　／　データ '+master.version));
  }
} catch {
  set('connection','ランキングデータを読み込めませんでした。HTTPで開き、再読み込みしてください。');
}
