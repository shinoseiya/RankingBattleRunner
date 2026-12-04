import { difficulty, modes, types } from './config.js';
import { weakness } from './storage.js';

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

function weakNames(groups, name) {
  const ids = Object.keys(groups).filter(id => weakness(groups[id]) > 0)
    .sort((a,b)=>weakness(groups[b])-weakness(groups[a])).slice(0,5);
  return ids.length ? ids.map(name).join('、') : '記録なし';
}

export function resultHtml(game, summary, result, categoryName) {
  const total = summary.total;
  const detail = game.mode === 'endless' ? [
    ['最終クリア数',game.correct],['過去最高クリア数',result.best],
    ['プレイ時間',time(game.elapsed)],['不正解回数',game.wrong]
  ] : [
    ['クリアタイム',time(game.elapsed)],['自己ベスト',time(result.best)],
    ['前回の自己ベストとの差',result.previous === null ? '初記録' : (game.elapsed>=result.previous?'+':'−') + seconds(Math.abs(game.elapsed-result.previous))],
    ['正解数',game.correct],['不正解回数',game.wrong],['通過した総ゲート数',total.seen]
  ];
  const items = [...detail,['正答率',ratio(total.right,total.seen)],['初回回答時の正答率',ratio(total.firstRight,total.first)],
    ['最大連続正解数',game.maxCombo],['平均判断時間',average(total)]];
  return '<p class="muted">'+escape(modes[game.mode]+' ／ '+difficulty[game.lanes]+' ／ データ '+game.version)+'</p>'+
    (result.improved?'<p class="card">★ 自己ベスト更新</p>':'') + (!result.saved?'<p role="alert">端末に記録を保存できませんでした。</p>':'') +
    stats(items) + '<h2>分野別成績</h2>' + breakdown(summary.categories,categoryName) +
    '<p class="card">苦手分野　'+escape(weakNames(summary.categories,categoryName))+'</p>'+
    '<div class="actions">'+button('review','間違えた問題を復習（'+game.misses.length+'）',true)+button('again','もう一度')+button('home','タイトル')+'</div>';
}

export function recordsHtml(store, selected, categoryName, rankingName) {
  const versions = Object.keys(store.versions).sort().reverse();
  const version = store.versions[selected];
  const selection = '<label>データバージョン <select id="record-version">'+versions.map(id=>
    '<option '+(id===selected?'selected ':'')+'value="'+escape(id)+'">'+escape(id)+'</option>').join('')+'</select></label>';
  if (!version) return '<div class="card">まだプレイ記録がありません。</div>';
  const total = version.total;
  const bests = Object.entries(version.bests).map(([key,best]) => {
    const [mode,lanes,categories,limit,interval] = JSON.parse(key);
    return [modes[mode],difficulty[lanes],mode === 'challenge' ? categoryName(categories[0]) : '全分野（'+categories.length+'）',
      mode==='endless'?limit+' ライフ':limit+' 問', seconds(interval), mode==='endless'?best+' 問':time(best)].map(escape);
  });
  return selection + stats([
    ['総プレイ回数',version.count],['累計正解数',total.right],['累計不正解数',total.seen-total.right],
    ['初回回答時の正答率',ratio(total.firstRight,total.first)],['平均判断時間',average(total)],['最終回答日時',localDate(total.last)],
    ['前回終了時の連続正解',version.streak],['最大連続正解',version.maxCombo]
  ]) + '<p class="card">苦手ランキング　'+escape(weakNames(version.rankings,rankingName))+'</p>'+
  '<h2>難易度別自己ベスト</h2>' +(bests.length ? table(['モード','難易度','分野','条件','間隔','記録'],bests) : '<p>完走記録はまだありません。</p>')+
  '<h2>分野別</h2>'+breakdown(version.categories,categoryName)+'<h2>ランキング別</h2>'+
  breakdown(version.rankings,rankingName)+'<h2>問題形式別</h2>'+breakdown(version.types,id=>types[id]??id);
}

function source(ranking) {
  const {source,year,period,classification,note} = ranking;
  return '<p class="muted">'+escape([period ?? year ?? '資料に年の記載なし',classification,note].filter(Boolean).join(' ／ '))+
    '<br>出典　<a href="'+escape(source.url)+'" target="_blank" rel="noopener noreferrer">'+escape(source.name)+'</a></p>';
}

function entryCells(entry, ranking) {
  return [escape(entry.name),escape(entry.rank+'位'),escape(number(entry.value)+' '+ranking.unit),
    entry.share === null || entry.share === undefined ? '—' : escape(entry.share+'%')];
}

export function reviewHtml(misses) {
  if (!misses.length) return '<p class="card">全問正解！ 復習する問題はありません。</p>';
  return misses.map(({question:q,selected},index) => {
    const ranking = q.ranking;
    const max = Math.max(...ranking.entries.map(item=>item.value ?? 0));
    const entries = q.type==='sequence' ? ranking.entries : ranking.entries.filter(item=>item.rank<=5);
    return '<details class="card" '+(index===0?'open':'')+'><summary>'+escape(q.title+'　'+q.prompt)+'</summary>'+
      '<p>選んだ答え　<strong>'+escape(selected.name)+'</strong><br>正しい答え　<strong>'+escape(q.answer.name)+'</strong></p>'+
      table(['選択肢','順位','実数値','全国シェア'],q.options.map(item=>entryCells(item,item.ranking??ranking)))+
      (q.type==='reverse'? q.options.map(item=>'<details><summary>'+escape(item.name+'の出典')+'</summary>'+source(item.ranking)+'</details>').join(''):'')+
      '<h2>'+escape(ranking.title+' ／ '+(q.type==='sequence'?'収録ランキング':'上位5位'))+'</h2>'+
      table(['対象','順位','実数値','全国シェア'],entries.map(entry=>{
        const cells=entryCells(entry,ranking);
        if (max>0 && entry.value>=0) cells[2]+='<span aria-hidden="true" class="bar" style="width:'+Math.round(entry.value/max*100)+'%"></span>';
        return cells;
      }))+source(ranking)+'</details>';
  }).join('');
}

