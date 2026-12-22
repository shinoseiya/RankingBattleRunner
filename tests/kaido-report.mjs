import {readFileSync,writeFileSync} from 'node:fs';
import {prepareMaster} from '../js/ranking-manager.js';
import {buildCurriculum,scopeAvailability} from '../js/curriculum.js';
import {questionPool} from '../js/question-generator.js';
import {buildTravel,categoriesFor,emptyHistory,preflight,seededRandom,Scheduler} from '../js/travel.js';
const read=path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url)));
const raw=read('masters/social_ranking_master_v03.json');
const travel=buildTravel(read('masters/kaido_knowledge_master_v02.json'),read('masters/social_knowledge_master_v01.json'),read('masters/social_basic_question_pool_v01.json'));
const master=prepareMaster(raw);
const curriculum=buildCurriculum(master,read('curriculum-mapping.json'),travel.common);
const output=[];
const line=(s='')=>output.push(s);
line('# 日本街道ランナー Ver.2.0 出題検証レポート');
line();
line('数値は同梱マスターから計算。出題候補は空の履歴で検査し、実際の過去履歴により変化する。ランキングの旧4学習範囲を維持したため、共通知識側の学年単位件数とは異なる。');
line();
line('## 原本');
line();
line('- ランキング '+raw.rankings.length+'指標（通常許可 '+raw.rankings.filter(q=>q.enabledByDefault).length+'、既定無効 '+raw.rankings.filter(q=>!q.enabledByDefault).length+'）');
line('- 五街道 '+travel.routes.length+'、宿 '+travel.routes.reduce((n,r)=>n+r.postCount,0)+'、経路ノード '+travel.kaido.checkpoints.length);
line('- 街道旧問題 '+travel.kaido.questions.length+'、統合基礎知識 '+travel.basic.questions.length+'、通常許可 '+travel.basic.questions.filter(q=>q.enabledByDefault&&q.eligibleGameSlots.includes('normal_basic_gate')).length+'、共通知識 '+travel.common.knowledgeItems.length);
line();
const format=['highest','specified_rank','lowest','reverse','sequence'];
line('## ランキングの出題可能指標');
line();
line('|学習範囲|レーン|分野|有効指標|上位|順位|下位|逆引き|並べ替え|目標|冷却検査|');
line('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
for(const scope of curriculum.scopes.values())for(const lanes of [3,4,5]){
 const avail=scopeAvailability(scope,lanes);
 const options={travel,categories:avail.categories,lanes,questionType:'ranking',routeId:'tokaido',history:emptyHistory(),version:master.version,random:seededRandom(123456)};
 const scheduler=new Scheduler(options);
 const questions=avail.categories.flatMap(cat=>scheduler.candidates(cat));
 const counts=format.map(type=>new Set(questions.filter(q=>q.type===type).map(q=>q.ranking.id)).size);
 let ok=false;for(let seed=1;seed<=4&&!ok;seed++)ok=preflight({...options,random:seededRandom(seed)},5).ok;
 line('|'+[scope.label,lanes,avail.categories.length,new Set(questions.map(q=>q.ranking.id)).size,...counts,avail.total,ok?'成立例あり':'候補不足'].join('|')+'|');
}
line();
line('## 学習範囲・分野・レーン別ランキング指標数');
line();
line('|学習範囲|分野|レーン|有効指標|上位|順位|下位|逆引き|並べ替え|5正答検査|');
line('|---|---|---:|---:|---:|---:|---:|---:|---:|---|');
for(const scope of curriculum.scopes.values())for(const category of scope.categories)for(const lanes of [3,4,5]){
 const o={travel,categories:[category],lanes,questionType:'ranking',routeId:'tokaido',history:emptyHistory(),version:master.version,random:seededRandom(123456)};
 const questions=new Scheduler(o).candidates(category);
 const count=new Set(questions.map(q=>q.ranking.id)).size;
 const counts=format.map(type=>new Set(questions.filter(q=>q.type===type).map(q=>q.ranking.id)).size);
 let ok=false;for(let seed=1;seed<=4&&count&&!ok;seed++)ok=preflight({...o,random:seededRandom(seed)},5).ok;
 line('|'+[scope.label,category.name,lanes,count,...counts,ok?'成立例あり':'候補不足'].join('|')+'|');
}
line();
line('## 基礎知識：街道・学年別の通常候補');
line();
line('全問題が3〜5択に対応するため、候補数はレーン間で共通。');
line();
line('|街道|学年|地理|歴史|公民|');
line('|---|---|---:|---:|---:|');
for(const route of travel.routes)for(const id of ['grade4-first','grade5','grade6']){
 const scope=curriculum.scopes.get(id);
 const cats=categoriesFor(travel,scope,route.routeId,'basic_knowledge',5);
 line('|'+[route.name,id==='grade4-first'?'小4':scope.label,...cats.map(c=>c.questions.length)].join('|')+'|');
}
line();
line('## 除外一覧');
line();
for(const [title,list] of [
 ['未分類',raw.rankings.filter(r=>!curriculum.classifications.get(r.id))],
 ['既定無効',raw.rankings.filter(r=>!r.enabledByDefault)],
 ['小6で5択の候補が生成されない',raw.rankings.filter(r=>!scopeAvailability(curriculum.scopes.get('grade6'),5).rankingIds.has(r.id))]
]){
 line('### '+title+'（'+list.length+'）');line();line(list.map(r=>'- '+r.id+' — '+r.title+' （'+r.verificationStatus+'）').join('\n')||'なし');line();
}
line('## 注意');
line();
line('既定無効62問を通常ゲートに使用しない。新規212問は編集点検等を行った原本で、教育専門家による全問校閲・出題頻度の実測は未実施。甲州・日光・奥州は既存汎用景観を使用。出題履歴による候補枯渇は開始前に確認し、進行中は残数を変更せず終了できる。');
writeFileSync(new URL('../KAIDO-AUDIT.md',import.meta.url),output.join('\n')+'\n');
