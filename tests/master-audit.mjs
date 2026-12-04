import {readFile} from 'node:fs/promises';
import {config,types} from '../js/config.js';
import {masterUrl,prepareMaster} from '../js/ranking-manager.js';
import {buildCurriculum,curriculumUrl,scopeAvailability} from '../js/curriculum.js';
import {questionPool} from '../js/question-generator.js';

const raw=JSON.parse(await readFile(masterUrl,'utf8'));
const master=prepareMaster(raw);
const curriculum=buildCurriculum(master,JSON.parse(await readFile(curriculumUrl,'utf8')));
const scopes=[...curriculum.scopes.values()];
const formats=Object.entries(types);
const eligible=new Set(master.categories.flatMap(category=>category.rankings.map(item=>item.id)));
const scopeRows=[];
const sections=[];
for(const scope of scopes){
  const included=raw.rankings.filter(item=>(curriculum.classifications.get(item.id)?.level??Infinity)<=scope.level);
  const available=Object.fromEntries([3,4,5].map(lanes=>[lanes,scopeAvailability(scope,lanes)]));
  scopeRows.push([scope.label,included.length,included.filter(item=>eligible.has(item.id)).length,
    ...[3,4,5].map(lanes=>available[lanes].rankingIds.size),...[3,4,5].map(lanes=>available[lanes].total)]);
  sections.push('', '## '+scope.label+' — '+scope.title,'');
  for(const lanes of [3,4,5]){
    const {categories,excluded,total}=available[lanes];
    sections.push('### '+lanes+'択','',categories.length+'分野・タイムアタック'+total+'問','');
    sections.push('| 分野 | 範囲内 | 有効 | いずれか | '+formats.map(([,label])=>label).join(' | ')+' |',
      '| --- | ---: | ---: | ---: | '+formats.map(()=>'---:').join(' | ')+' |');
    for(const category of scope.categories){
      const pool=questionPool(category,lanes);
      const distinct=templates=>new Set(templates.map(item=>item.ranking.id)).size;
      sections.push('| '+[category.name,category.intendedCount,category.rankings.length,distinct(pool),
        ...formats.map(([type])=>distinct(pool.filter(item=>item.type===type)))].join(' | ')+' |');
    }
    sections.push('', '対象外の分野'+(excluded.length?'　'+excluded.map(item=>item.name+'（'+item.reason+'）').join('、'):'　なし'),'');
  }
}

const grand=scopes.at(-1);
const five=scopeAvailability(grand,5).rankingIds;
const formatted = item=>'- '+item.title+'（'+item.id+' ／ '+(master.categories.find(c=>c.id===item.categoryId)?.name??item.categoryId)+'）';
const list=(title,items)=>['## '+title,'',...(items.length?items.map(formatted):['なし']),''];
const missing=raw.rankings.filter(item=>eligible.has(item.id)&&curriculum.classifications.get(item.id)&&!five.has(item.id));
console.log([
  '# 学年別の出題監査','',
  'マスター '+master.version+' ／ 学年分類 '+curriculum.version+' ／ 出題ルール '+config.rulesVersion+' ／ 回答時間 '+config.gateInterval/1000+'秒','',
  '「範囲内」は無効データも含む分類済みの件数です。「有効」は通常出題・検証条件を満たす件数です。「いずれか」はその難易度で問題を組み立てられるランキングの数です。逆引きは正答となる指標を数えています。','',
  '| 学習範囲 | 範囲内 | 有効 | 3択 | 4択 | 5択 | 必要数・3択 | 必要数・4択 | 必要数・5択 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...scopeRows.map(row=>'| '+row.join(' | ')+' |'),...sections,
  ...list('未分類ランキング',raw.rankings.filter(item=>!curriculum.classifications.get(item.id))),
  ...list('未検証ランキング',raw.rankings.filter(item=>!['primary_checked','secondary_checked'].includes(item.verificationStatus))),
  ...list('初期無効のランキング',raw.rankings.filter(item=>item.enabledByDefault!==true)),
  ...list('有効だが小6でも5択を生成できないランキング',missing),
  'データ上の制約で逆引きを生成できない組み合わせでは、ほかの形式に重みを再配分します。河川の長さ・湖の最大水深は学年分類のみ反映され、現在のマスターでは初期無効です。耕地面積・耕地率など未収録の指標は候補に含みません。'
].join('\n'));
