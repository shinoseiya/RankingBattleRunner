import { difficulty, modes, scopeLabel, studyScopes, types } from './config.js';
import { blank, weakness } from './storage.js';

export const escape = value => String(value ?? '').replace(/[&<>"']/g,char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[char]));

export function time(ms) {
  if (!Number.isFinite(ms)) return '—';
  const hundredths = Math.floor(ms/10);
  return Math.floor(hundredths/6000) + ':' + String(Math.floor(hundredths/100)%60).padStart(2,'0') + '.' + String(hundredths%100).padStart(2,'0');
}

const seconds = ms => (ms/1000).toFixed(2) + '秒';
const ratio = (right,n) => n ? (right/n*100).toFixed(1) + '%' : '—';
const average = stat => stat.decisionCount ? seconds(stat.decisionTotal/stat.decisionCount) : '未測定';
const localDate = date => date ? new Date(date).toLocaleString('ja-JP') : '—';
const number = value => Number.isFinite(value) ? value.toLocaleString('ja-JP') : '—';

export const button = (action, label, primary = false) =>
  '<button type="button" class="' + (primary?'primary':'plain') + '" data-action="' + action + '">' + escape(label) + '</button>';

export const stats = rows => '<div class="stat-grid">' + rows.map(([key,value]) =>
  '<div><span>' + escape(key) + '</span><strong>' + escape(value) + '</strong></div>').join('') + '</div>';

function table(headers, rows) {
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(key => '<th scope="col">'+escape(key)+'</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('') + '</tbody></table></div>';
}

function breakdown(groups, name) {
  return table(['項目','正答率','初回正答率','平均判断','最終回答'],Object.entries(groups).map(([id,stat]) => [
    name(id), ratio(stat.right,stat.seen), ratio(stat.firstRight,stat.first), average(stat), localDate(stat.last)
  ].map(escape)));
}

function weakNames(groups, name, questionType) {
  const ids = Object.keys(groups).filter(id => weakness(groups[id],questionType) > 0)
    .sort((a,b)=>weakness(groups[b],questionType)-weakness(groups[a],questionType)).slice(0,5);
  return ids.length ? ids.map(name).join('、') : '記録なし';
}

export function resultHtml(game, summary, result, categoryName, linkedLaunch=false) {
  const total = summary.total;
  const detail = game.mode === 'endless' ? [
    ['最終クリア数',game.correct],['過去最高クリア数',result.best],
    ['プレイ時間',time(game.elapsed)],['不正解回数',game.wrong]
  ] : [
    [game.exhausted?'経過時間':'クリアタイム',time(game.elapsed)],['自己ベスト',time(result.best)],
    ['前回の自己ベストとの差',result.previous === null ? '初記録' : (game.elapsed>=result.previous?'+':'−') + seconds(Math.abs(game.elapsed-result.previous))],
    ['正解数',game.correct+' / '+game.total],['不正解回数',game.wrong],['通過した総ゲート数',total.seen]
  ];
  const items = [...detail,['正答率',ratio(total.right,total.seen)],['初回回答時の正答率',ratio(total.firstRight,total.first)],
    ['最大連続正解数',game.maxCombo],['平均判断時間',average(total)]];
  return '<p class="muted">'+escape(modes[game.mode]+' ／ '+scopeLabel(game.scopeId)+' ／ '+difficulty[game.lanes]+' ／ データ '+game.version)+'</p>'+
    (result.improved?'<p class="card">★ 自己ベスト更新</p>':'') + (!result.saved?'<p role="alert">端末に記録を保存できませんでした。</p>':'') +
    stats(items) + '<h2>分野別成績</h2>' + breakdown(summary.categories,categoryName) +
    '<p class="card">苦手分野　'+escape(weakNames(summary.categories,categoryName,game.questionType))+'</p>'+
    '<div class="actions">'+button('review','間違えた問題を復習（'+game.misses.length+'）',true)+
    button('again',linkedLaunch?'設定を確認して再挑戦（報酬対象外）':'設定を確認して再挑戦')+button('home','タイトル')+'</div>';
}

export function nakamaHtml(link) {
  const {session,reportState,receipt,test,returnUrl} = link;
  const messages = {
    ready:'報酬対象モードを開始できます。',
    starting:'なかまひろばにプレイ開始を送信中です。',
    'start-error':link.launch==='invalid'?'連携情報が無効です。なかまひろばから開き直してください。':
      '開始通信に失敗しました。なかまひろばから開き直してください。',
    used:'この画面からの再プレイは報酬対象外です。報酬対象として遊ぶには、なかまひろばから新しく起動してください。'
  };
  const reporting = {
    sending:'学習結果を送信中です。',
    sent:'なかまひろばが学習結果を受け付けました。',
    retryable:'学習結果を送信できませんでした。同じ結果を再送できます。',
    expired:'連携セッションの期限が切れました。なかまひろばから開き直してください。',
    failed:'学習結果を送信できませんでした。なかまひろばから開き直してください。'
  };
  const lines = [reporting[reportState]];
  if (test) lines.push('テストプレイです。なかまひろばの学習記録と報酬は付与されません。');
  if (reportState==='sent') {
    if (Number.isInteger(receipt?.mission?.completed) && Number.isInteger(receipt?.mission?.required)) {
      lines.push('今日のチャレンジ '+receipt.mission.completed+'／'+receipt.mission.required+'ゲーム達成');
    }
    if (typeof receipt?.criteria_met==='boolean') lines.push('完了条件 '+(receipt.criteria_met?'達成':'未達成'));
    if (typeof receipt?.reward_eligible==='boolean') lines.push('報酬 '+(receipt.reward_eligible?'対象':'対象外'));
    if (typeof receipt?.reward?.unlocked==='boolean') {
      const stamp = receipt.reward.newly_unlocked===true?'今回解禁':receipt.reward.unlocked?'解禁済み':'未解禁';
      const available = receipt.reward.count ?? receipt.mission?.limited_count;
      lines.push('限定スタンプ '+stamp+(Number.isInteger(available)?'（使えるスタンプ '+available+'個）':''));
    }
  }
  return '<strong>なかまひろば</strong><div role="status">'+[...lines,messages[session]].filter(Boolean)
    .map(line=>'<p>'+escape(line)+'</p>').join('')+'</div><div class="actions">'+
    (reportState==='retryable'?button('bbs-retry','学習結果を再送',true):'')+
    (session==='start-error'?button('bbs-practice','報酬対象外で通常プレイ'):'')+
    (returnUrl?button('bbs-return','なかまひろばに戻る'):'')+'</div>';
}

export function recordsHtml(store, selected, categoryName, rankingName, coverage = [], currentVersion) {
  const versions = [...new Set([...Object.keys(store.versions),currentVersion].filter(Boolean))].sort().reverse();
  const version = store.versions[selected];
  const questionType=selected?.endsWith('-basic')?'basic_knowledge':'ranking';
  const selection = versions.length ? '<label>データバージョン <select id="record-version">'+versions.map(id=>
    '<option '+(id===selected?'selected ':'')+'value="'+escape(id)+'">'+escape(id)+'</option>').join('')+'</select></label>' : '';
  const total = version?.total ?? blank();
  const rankings = version?.rankings ?? {};
  const savedScopes = Object.entries(version?.scopes??{}).map(([key,entry])=>({id:JSON.parse(key)[0],...entry}));
  const byScope = studyScopes.map(({id,label})=>{
    const sessions=savedScopes.filter(item=>item.id===id);
    const ids=coverage.find(scope=>scope.id===id)?.rankingIds;
    const done=ids?[...ids].filter(ranking=>rankings[ranking]?.seen):[];
    return [label,sessions.reduce((n,s)=>n+s.count,0),
      ratio(sessions.reduce((n,s)=>n+s.total.right,0),sessions.reduce((n,s)=>n+s.total.seen,0)),
      ids?.size??'—',ids?done.length:'—',ids?ids.size-done.length:'—',ids?done.filter(ranking=>weakness(rankings[ranking],questionType)>0).length:'—'].map(escape);
  });
  const bests = Object.entries(version?.bests??{}).map(([key,best]) => {
    const [mode,lanes,categories,limit,interval,scopeId,curriculumVersion,rulesVersion,questionType,routeId,detailCategory] = JSON.parse(key);
    return [scopeLabel(scopeId),modes[mode]+(questionType?' ／ '+(questionType==='ranking'?'ランキング':'基礎知識')+' ／ '+routeId+(detailCategory?' ／ '+detailCategory.split('|').at(-1):''):'') ,difficulty[lanes],mode === 'challenge' ? categoryName(categories[0]) : '対象分野（'+categories.length+'）',
      mode==='endless'?(rulesVersion?.startsWith('kaido-')?'任意終了':limit+' ライフ'):limit+' 問',seconds(interval),scopeId?curriculumVersion+' ／ '+rulesVersion:'—',
      mode==='endless'?best+' 問':time(best)].map(escape);
  });
  const mastery = Object.entries(rankings).map(([id,stat])=>[
    rankingName(id), stat.seen,ratio(stat.right,stat.seen),ratio(stat.firstRight,stat.first),
    stat.first>=5 && stat.firstRight/stat.first>=.8?'定着の目安':weakness(stat,questionType)>0?'要復習':'練習中'
  ].map(escape));
  const legacyCount = (version?.count??0)-savedScopes.reduce((n,item)=>n+item.count,0);
  return selection + stats([
    ['総プレイ回数',version?.count??0],['累計正解数',total.right],['累計不正解数',total.seen-total.right],
    ['初回回答時の正答率',ratio(total.firstRight,total.first)],['平均判断時間',average(total)],['最終回答日時',localDate(total.last)],
    ['前回終了時の連続正解',version?.streak??0],['最大連続正解',version?.maxCombo??0]
  ]) + '<h2>学習範囲別</h2>'+table(['学習範囲','プレイ回数','正答率','出題可能','回答済み','未出題','苦手'],byScope)+
  (legacyCount>0?'<p class="muted">旧仕様のプレイ '+legacyCount+'回</p>':'')+
  '<p class="muted">出題可能数は3〜5択の合計から重複を除いた数です。回答済みと苦手の集計には、学習範囲を横断した回答履歴を使います。</p>'+
  '<p class="card">苦手ランキング　'+escape(weakNames(rankings,rankingName,questionType))+'</p>'+
  '<h2>学習範囲・難易度別の自己ベスト</h2>' +(bests.length ? table(['学習範囲','モード','難易度','分野','条件','間隔','分類版／ルール版','記録'],bests) : '<p>完走記録はまだありません。</p>')+
  '<h2>分野別</h2>'+breakdown(version?.categories??{},categoryName)+'<h2>ランキング別の習熟状況</h2>'+
  (mastery.length?table(['指標','回答数','正答率','初回正答率','習熟の目安'],mastery):'<p>まだ回答記録がありません。</p>')+
  '<h2>問題形式別</h2>'+breakdown(version?.types??{},id=>types[id]??id);
}

function source(ranking) {
  const {source,year,period,rankScope,notes,valuePrecision} = ranking;
  const url = source.page && !source.url.includes('#') ? source.url+'#page='+source.page : source.url;
  const precision = valuePrecision==='published' ? null : '概数・丸め値';
  return '<p class="muted">'+escape([period ?? year ?? '資料に年の記載なし',rankScope,precision,notes].filter(Boolean).join(' ／ '))+
    '<br>出典　<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+escape(source.name)+'</a></p>';
}

function percent(value) {
  return Number.isFinite(value) ? escape(value.toLocaleString('ja-JP',{maximumFractionDigits:3})+'%') : '—';
}

function entryCells(entry, ranking, scopeShare) {
  const rank = !ranking.comparisonOnly && Number.isInteger(entry.rank) && entry.rank>0
    ? entry.rank+'位'+(entry.tied?'（同順位）':'') : '—';
  const cells = [escape(entry.name),escape(rank),escape(number(entry.value)+' '+ranking.unit),percent(entry.share)];
  if (scopeShare) cells.push(percent(entry.scopeShare));
  return cells;
}

export function reviewHtml(misses) {
  if (!misses.length) return '<p class="card">全問正解！ 復習する問題はありません。</p>';
  return misses.map(({question:q,selected},index) => {
    if(q.questionType==='basic_knowledge'||(q.type==='sequence'&&q.answer.order)) {
      const sources=q.sources??(q.ranking.source?[{title:q.ranking.source.name,url:q.ranking.source.url}]:[]);
      return '<details class="card" open><summary>'+escape(q.title+'　'+q.prompt)+'</summary><p>回答　'+escape(selected.name)+'<br>正解　'+escape(q.answer.name)+'</p><p>'+escape(q.explanation)+(q.answer.order?'<br>'+q.ranking.valid.map(e=>escape(e.rank+'位 '+e.name+' '+e.value+' '+q.ranking.unit)).join('<br>'):'')+'</p>'+sources.map(source=>'<p><a href="'+escape(source.url)+'" target="_blank" rel="noopener noreferrer">'+escape(source.title)+'</a></p>').join('')+'</details>';
    }
    const ranking = q.ranking;
    const max = Math.max(...ranking.valid.map(item=>item.value));
    const top = ranking.valid.filter(item=>Number.isInteger(item.rank) && item.rank>0 && item.rank<=5);
    const entries = q.type==='sequence' ? ranking.valid : ranking.comparisonOnly || !top.length ? ranking.valid.slice(0,5) : top;
    const scopeShare = [...q.options,...entries].some(entry=>Number.isFinite(entry.scopeShare));
    const columns = ['順位','実数値','全国シェア',...(scopeShare?['地域内構成比']:[])];
    const heading = q.type==='sequence' ? '収録ランキング' : ranking.comparisonOnly || !top.length ? '掲載値の例' : '収録上位5位';
    return '<details class="card" '+(index===0?'open':'')+'><summary>'+escape(q.title+'　'+q.prompt)+'</summary>'+
      '<p>選んだ答え　<strong>'+escape(selected.name)+'</strong><br>正しい答え　<strong>'+escape(q.answer.name)+'</strong></p>'+
      table(['選択肢',...columns],q.options.map(item=>entryCells(item,item.ranking??ranking,scopeShare)))+
      (q.type==='reverse'? q.options.map(item=>'<details><summary>'+escape(item.name+'の出典')+'</summary>'+source(item.ranking)+'</details>').join(''):'')+
      '<h2>'+escape(ranking.title+' ／ '+heading)+'</h2>'+
      table(['対象',...columns],entries.map(entry=>{
        const cells=entryCells(entry,ranking,scopeShare);
        if (max>0 && entry.value>=0) cells[2]+='<span aria-hidden="true" class="bar" style="width:'+Math.round(entry.value/max*100)+'%"></span>';
        return cells;
      }))+source(ranking)+'</details>';
  }).join('');
}
