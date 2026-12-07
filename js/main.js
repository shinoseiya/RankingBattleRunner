import { config, difficulty, modes, types } from './config.js';
import { loadMaster } from './ranking-manager.js';
import { loadCurriculum, scopeAvailability } from './curriculum.js';
import { courseTarget, Game } from './game-engine.js';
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
let master, curriculum, selection, game, feedback, notice, result, finishAt, renderedQuestion, displayedCount, backTo, recordVersion;
let screen = 'menu', lastTime = performance.now(), startNotice = -Infinity, activePointer = null;
let linkedRun = false;
const nakama = createNakamaAdapter({changed:renderNakama});
const categoryName = id => master?.categories.find(item=>item.id===id)?.name ?? id;
const rankingName = id => master?.catalog.find(item=>item.id===id)?.title ?? id;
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
  set('time-description',scope.label+'・'+eligible.categories.length+'分野・'+eligible.total+'問');
}

function chooseScope(mode) {
  if (!curriculum) return;
  const selected=defaultScope();
  const lanes=defaultLanes();
  selection={mode,scope:selected,lanes};
  page(modes[mode],'<h2>学習範囲を選ぶ</h2><p class="muted">中学受験向けの学習範囲の目安です。学校や塾によって学習時期は異なります。</p>'+
    (mode==='endless' && nakama.launch!=='standalone'?'<p class="card">総合エンドレスは、なかまひろばの報酬対象外です。</p>':'')+
    '<p class="muted">'+escape(difficulty[lanes]+'・'+lanes+'択でのタイムアタック必要数と出題可能ランキング数です。')+'</p><div class="pick-grid scope-grid">'+
    [...curriculum.scopes.values()].map(scope=>{
      const {categories,total,rankingIds}=scopeAvailability(scope,lanes);
      return '<button type="button" class="pick" data-scope="'+scope.id+'" aria-pressed="'+(selected.id===scope.id)+'">'+
        escape(scope.label+' — '+scope.title)+'<small>'+escape(categories.length+'分野・'+total+'問 ／ '+rankingIds.size+'ランキング')+
        '</small><small>'+escape(scope.categories.map(category=>category.name).join('、'))+'</small></button>';
    }).join('')+'</div>');
}

function chooseDifficulty() {
  const {mode,scope,lanes:selected}=selection;
  page(modes[mode],'<p class="muted">'+escape(scope.label+' — '+scope.title)+'</p><h2>難易度を選ぶ</h2><div class="pick-grid">'+
    [3,4,5].map(lanes=>'<button type="button" class="pick" data-lanes="'+lanes+'" aria-pressed="'+(selected===lanes)+
      '"><span class="lane-icon" aria-hidden="true">'+'<i></i>'.repeat(lanes)+'</span>'+difficulty[lanes]+
      '<small>'+lanes+'レーン ／ '+lanes+'択</small></button>').join('')+'</div>',()=>chooseScope(mode));
}

function chooseCategory() {
  const {scope,lanes}=selection;
  const available=scopeAvailability(scope,lanes);
  page('分野を選ぶ','<p class="muted">'+escape(scope.label+' ／ '+difficulty[lanes])+'</p><div class="pick-grid">'+scope.categories.map((category,index)=>{
    const active=available.categories.includes(category);
    const label=active?config.challengeQuota+'問クリア':available.excluded.find(item=>item.name===category.name)?.reason??'出題データ不足';
    return '<button type="button" class="pick" '+(active?'':'disabled ')+'data-category="'+index+'">'+
      escape(category.name)+'<small>'+escape(label)+'</small></button>';
  }).join('')+'</div>',chooseDifficulty);
}

function setup(category) {
  const {mode,scope,lanes}=selection;
  const available=scopeAvailability(scope,lanes);
  const categories=mode==='challenge'?available.categories.filter(item=>item===category):available.categories;
  const excluded=available.excluded.length ? '<div class="card" role="status"><p>今回の対象外</p><ul>'+
    available.excluded.map(item=>'<li>'+escape(item.name+'（'+item.reason+'）')+'</li>').join('')+'</ul></div>' : '';
  if (!categories.length) {
    page('出題データが不足しています',excluded||'<p class="card">この条件で遊べる分野がありません。</p>',
      mode==='challenge'?chooseCategory:chooseDifficulty);
    return;
  }
  const first=mode==='endless'?'対象分野からランダム':categories[0].name;
  const amount=mode==='endless'?config.lives+'ライフ':courseTarget(mode,categories.length)+'問';
  Object.assign(selection,{category,categories});
  page('スタート準備','<div class="card"><p>'+
    escape(modes[mode]+' ／ '+scope.label+' ／ '+difficulty[lanes]+'（'+lanes+'レーン）')+'</p><p>'+
    escape((mode==='endless'?'初期ライフ　':'必要クリア数　')+amount)+'</p><p>最初の分野　'+escape(first)+'</p></div>'+
    (mode==='endless' && nakama.launch!=='standalone'?'<p class="card">総合エンドレスは、なかまひろばの報酬対象外です。</p>':'')+
    excluded+'<div class="actions">'+button('start','カウントダウンを開始',true)+'</div>',
    mode==='challenge'?chooseCategory:chooseDifficulty);
}

function event(name,value) {
  if (name === 'finish') {
    finishAt = performance.now();
    audio.stopMusic(true);
    audio.sound(value?'win':'lose');
    result = recordRun(store,game,true);
    if (linkedRun) void nakama.finish(game);
    return;
  }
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
  const decision = await nakama.start(pendingSelection.mode,courseTarget(pendingSelection.mode,pendingSelection.categories.length),{practice});
  if (decision==='blocked' || screen==='race') return;
  linkedRun = decision==='linked';
  const version = getVersion(store,master.version);
  game = new Game({ ...pendingSelection, version:master.version,scopeId:pendingSelection.scope.id,curriculumVersion:curriculum.version,
    weakness:id=>settings.weakness ? weakness(version.rankings[id]) : 0, emit:event });
  game.phaseStart = performance.now();
  feedback = null;
  notice = '';
  result = null;
  finishAt = null;
  displayedCount = null;
  renderedQuestion = null;
  startNotice = -Infinity;
  renderer.lane = null;
  $('life-panel').hidden = game.mode !== 'endless';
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
    category:g.category.theme ?? g.category.id, lanes:g.lanes, selected:g.selected, time:projectionTime,
    gateTime:ending?0:g.nextGate-elapsed,
    options:ending?feedback?.question.options:q.options,
    feedback:effect, runnerTime:anim, finishAge,
    mood:ending?(g.lives===0?'lose':'win'):effect?(effect.correct?'correct':'wrong'):null,
    timeStamp: now
  });
  set('course',g.category.name+'コース');
  set('clock',time(elapsed));
  set('progress',Number.isFinite(g.total)?g.correct+' / '+g.total:g.correct+' 問');
  set('errors',g.wrong);
  set('lives',g.lives);
  set('combo',g.combo>1?g.combo+' COMBO':'');
  const meter = $('course-progress');
  meter.max = Number.isFinite(g.total)?g.total:g.batchQuota;
  meter.value = Number.isFinite(g.total)?g.correct:g.batchCorrect;
  set('format',types[q.type]+(g.retrying?' ／ 再チャレンジ':''));
  set('question-title',q.title);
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
    $('candidates').innerHTML = q.options.map((option,lane)=>'<button type="button" data-lane="'+lane+'">'+escape(option.name)+'</button>').join('');
  }
  [...$('candidates').children].forEach((element,lane)=>element.setAttribute('aria-pressed',String(lane===g.selected)));
  if (g.phase === 'paused') {
    overlay('<strong>ポーズ</strong><div class="actions">'+button('resume','走行を再開',true)+button('quit','タイトルに戻る')+'</div>');
  } else if (g.phase === 'countdown') {
    const target = Number.isFinite(g.total)?g.total+'問クリア':g.lives+'ライフ';
    overlay('<p>'+escape(modes[g.mode]+' ／ '+selection.scope.label+' ／ '+difficulty[g.lanes])+'</p><p>'+escape(g.category.name+' ／ '+target)+'</p><strong>'+ (displayedCount ?? 3) +'</strong>');
  } else if (ending) {
    overlay('<strong>'+ (g.lives===0?'ゲーム終了':'GOAL!') +'</strong>');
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
  page(game.mode==='endless'?'走行リザルト':'クリアリザルト',
    resultHtml(game,runSummary(game),result,categoryName,nakama.launch!=='standalone'),home);
}

function records() {
  const versions = Object.keys(store.versions);
  recordVersion ??= master?.version ?? versions.sort().at(-1);
  const coverage = recordVersion===master?.version || !recordVersion ?
    [...(curriculum?.scopes.values()??[])].map(scope=>({
      id:scope.id, rankingIds:new Set([3,4,5].flatMap(lanes=>[...scopeAvailability(scope,lanes).rankingIds]))
    })) : [];
  page('学習記録',recordsHtml(store,recordVersion,categoryName,rankingName,coverage,master?.version));
}

function help() {
  page('遊び方','<div class="card"><p>上の問題を読み、正しい答えのゲートがあるレーンに移ろう。ゲートを通過した瞬間に判定されます。</p>'+
    '<p>道路・ゲートをタップまたはクリック。スワイプと左右キーで隣のレーン、数字キー1〜5で指定したレーンに移れます。Escでポーズできます。</p>'+
    '<p>ゲートは'+config.gateInterval/1000+'秒ごと。ミスすると答えが表示され、配置を変えた同じ問題が来ます。連続順位では現在の順位から再挑戦します。</p></div>'+
    '<h2>出題形式</h2><div class="card"><p>上位・下位比較は選択肢の中で比べます。順位指定は指定の順位を探します。逆引きは対象の順位から指標を探します。連続順位は1位から順に通ります。</p></div>'+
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
    start:()=>start(), resume, home, again:()=>start(true),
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
  if (which) ({ help, records, settings:openSettings })[which]?.();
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
    if (selection.mode==='challenge') chooseCategory();
    else setup();
  }
  if (category!==undefined) setup(selection.scope.categories[Number(category)]);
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
  const rect = track.getBoundingClientRect();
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
  curriculum = await loadCurriculum(master);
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
