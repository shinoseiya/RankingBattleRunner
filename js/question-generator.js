import { config } from './config.js';

const poolCache = new WeakMap();

export function shuffle(array, random = Math.random) {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function separated(ranking, left, right) {
  const gap = Math.abs(left.value - right.value);
  const scale = Math.max(Math.abs(left.value),Math.abs(right.value));
  const tolerance = Number.EPSILON * Math.max(1,scale) * 8;
  return gap > ranking.roundingWidth + tolerance && gap + tolerance >= scale * ranking.minGap;
}

function separatedChoices(ranking, answer, candidates, lanes) {
  const options = [answer];
  for (const candidate of candidates) {
    if (options.every(item=>separated(ranking,candidate,item))) options.push(candidate);
    if (options.length === lanes) return options;
  }
  return null;
}

function comparisonQuestions(ranking, type, lanes) {
  const sorted = type === 'highest' ? ranking.valid : [...ranking.valid].reverse();
  const optionsByAnswer = sorted.flatMap((answer,index)=>{
    const choices = separatedChoices(ranking,answer,sorted.slice(index+1),lanes);
    if (!choices) return [];
    const leading = type === 'highest' ? index < config.examRankLimit :
      choices.some(entry=>ranking.valid.indexOf(entry)<config.examRankLimit);
    return [{ type,ranking,answer,options:choices,priority:leading ? (type==='highest' && index===0 ? 3 : 1) : .035,
      key:ranking.id+':'+type+':'+answer.entityId }];
  });
  if (type === 'lowest' && ranking.nationalMinimum && optionsByAnswer[0]?.answer === sorted[0] &&
      ranking.known.includes(sorted[0]) && sorted[0].rank === ranking.valid.length) {
    const candidate = optionsByAnswer[0];
    optionsByAnswer.push({ ...candidate, nationalMinimum:true, priority:.18, key:candidate.key+':national' });
  }
  return optionsByAnswer;
}

const fits = (ranking, lanes) => ranking.enabledByDefault === true &&
  lanes >= (ranking.minLaneCountAvailable ?? 3) &&
  lanes <= ranking.maxLaneCountAvailable && ranking.valid.length >= lanes;

function rankLimit(ranking,category) {
  return Number.isInteger(ranking.maxSpecifiedRank)
    ? Math.min(ranking.maxSpecifiedRank,category.rankCap??config.examRankLimit)
    : 0;
}

function buildPool(category, lanes) {
  const pool = [];
  const reverse = new Map();
  for (const ranking of category.rankings.filter(item=>fits(item,lanes))) {
    const { known, allowedQuestionTypes: allowed } = ranking;
    for (const type of ['highest','lowest']) {
      if (allowed.includes(type)) pool.push(...comparisonQuestions(ranking,type,lanes));
    }
    if (known.length >= lanes && allowed.includes('specified_rank')) {
      for (const answer of known.filter(entry=>entry.rank<=rankLimit(ranking,category))) {
        pool.push({ type:'specified_rank',ranking,answer,priority:answer.rank===1?3:1,
          key:ranking.id+':rank:'+answer.rank });
      }
    }
    if (known.length >= lanes && allowed.includes('sequence')) {
      const sequence = [];
      for (let rank=1;rank<=Math.min(config.maxSequence,rankLimit(ranking,category));rank++) {
        const entry = known.find(item=>item.rank===rank);
        if (!entry) break;
        sequence.push(entry);
      }
      if (sequence.length>=2) pool.push({ type:'sequence',ranking,sequence,priority:1,key:ranking.id+':sequence' });
    }
    if (allowed.includes('reverse') && rankLimit(ranking,category)>0 && (ranking.period || Number.isInteger(ranking.year))) {
      const scope = ranking.national ? '全国' : ranking.rankScope;
      const period = ranking.period ?? ranking.year;
      for (const entry of known) {
        const key = JSON.stringify([ranking.reverseGroup??ranking.entityType,entry.entityId,period,scope]);
        if (!reverse.has(key)) reverse.set(key,{ options:[],entity:entry,scope,period });
        reverse.get(key).options.push({
          ...entry, entityId:ranking.id, name:ranking.title, shortName:ranking.shortTitle??ranking.title, ranking
        });
      }
    }
  }
  for (const [key,{options,entity,scope,period}] of reverse) {
    for (const answer of options) {
      if (answer.rank>rankLimit(answer.ranking,category)) continue;
      const distractors = options.filter(item=>item.rank!==answer.rank &&
        item.name!==answer.name && item.shortName!==answer.shortName);
      const distinct = distractors.filter((choice,i)=>distractors.findIndex(other=>
        other.name===choice.name || other.shortName===choice.shortName)===i);
      if (distinct.length<lanes-1) continue;
      pool.push({ type:'reverse', ranking:answer.ranking, answer, options:[answer,...distinct],entity,scope,period,
        priority:answer.rank===1?3:1,key:key+':'+answer.rank+':'+answer.entityId });
    }
  }
  return pool.filter(item=>(category.weights?.[item.type]??config.questionWeights[item.type])>0);
}

export function questionPool(category, lanes) {
  if (!poolCache.has(category)) poolCache.set(category,new Map());
  const cache = poolCache.get(category);
  if (!cache.has(lanes)) cache.set(lanes,buildPool(category,lanes));
  return cache.get(lanes);
}

function weighted(items, weight, random) {
  let target = random() * items.reduce((sum,item)=>sum+weight(item),0);
  return items.find(item=>(target-=weight(item))<0) ?? items.at(-1);
}

function wording(ranking,type) {
  if (/標高|気温|人口密度/.test(ranking.title)) return type==='highest'?'高い':'低い';
  if (/面積/.test(ranking.title)) return type==='highest'?'広い':'狭い';
  if (ranking.unit==='時間' || ranking.unit==='km') return type==='highest'?'長い':'短い';
  const large = /率|シェア/.test(ranking.title);
  if (type==='highest') return large ? '大きい' : '多い';
  return large ? '小さい' : '少ない';
}

export class QuestionGenerator {
  constructor(categories, lanes, {random=Math.random,weakness=()=>0}={}) {
    this.random = random;
    this.weakness = weakness;
    this.lanes = lanes;
    this.pools = new Map(categories.map(category=>[category.id,questionPool(category,lanes)]));
    this.laneUse = Array(lanes).fill(0);
    this.previous = new Map();
  }

  next(category, remaining) {
    const allowed = this.pools.get(category.id).filter(item=>item.type!=='sequence' || remaining>=2);
    const availableTypes = [...new Set(allowed.map(item=>item.type))];
    if (!availableTypes.length) throw new Error('この分野に使用できる出題候補がありません。');
    const type = weighted(availableTypes,name=>category.weights?.[name]??config.questionWeights[name],this.random);
    const withinType = allowed.filter(item=>item.type===type);
    const previous = this.previous.get(category.id);
    const alternatives = withinType.filter(item=>item.key!==previous?.key);
    const distinct = alternatives.filter(item=>item.ranking.id!==previous?.ranking.id);
    const pool = distinct.length ? distinct : alternatives.length ? alternatives : withinType;
    const groups = new Map();
    for (const item of pool) {
      if (!groups.has(item.ranking)) groups.set(item.ranking,[]);
      groups.get(item.ranking).push(item);
    }
    const ranking = weighted([...groups.keys()],model=>
      (1 + config.importanceWeight * (model.importance ?? 1)) *
      (model.examPriority==='core' ? 1.5 : 1) *
      (model.curriculum?.learningDepth==='basic' ? 1.3 : 1) *
      (1 + config.weaknessWeight * this.weakness(model.id)),this.random);
    const item = weighted(groups.get(ranking),candidate=>candidate.priority,this.random);
    this.previous.set(category.id,item);
    if (type==='sequence') {
      const sequence = item.sequence.slice(0,remaining);
      return sequence.map((answer,index)=>this.materialize({...item,answer,step:index+1,length:sequence.length}));
    }
    return [this.materialize(item)];
  }

  materialize(item) {
    const {type,ranking,answer} = item;
    const scope = ranking.national ? '全国' : ranking.rankScope;
    const qualifiedScope = scope && scope!=='全国' ? '「'+scope+'」で' : '全国';
    let distractors;
    if (item.options) {
      distractors = shuffle(item.options.filter(entry=>entry.entityId!==answer.entityId),this.random).slice(0,this.lanes-1);
    } else {
      const near = ranking.known.filter(entry=>entry.entityId!==answer.entityId)
        .sort((a,b)=>Math.abs(a.rank-answer.rank)-Math.abs(b.rank-answer.rank))
        .slice(0,this.lanes+1);
      distractors = shuffle(near,this.random).slice(0,this.lanes-1);
    }
    const prompts = {
      highest:['次のうち、最も'+wording(ranking,type)+'のは？',ranking.rankScope],
      lowest:[(item.nationalMinimum?'全国47都道府県で':'次のうち、')+'最も'+wording(ranking,type)+'のは？',ranking.rankScope],
      specified_rank:[qualifiedScope+'第'+answer.rank+'位は？','順位を思い出そう'],
      reverse:['次のうち、'+item.entity?.name+'が'+qualifiedScope+'第'+answer.rank+'位の指標は？','各指標の順位を比べよう'],
      sequence:[qualifiedScope+'第'+answer.rank+'位を通過しよう','連続順位　'+item.step+' ／ '+item.length]
    };
    const [prompt,detail] = prompts[type];
    const options = [answer,...distractors];
    return this.place({...item,options,prompt,detail,
      title:type==='reverse'?'順位から指標を探そう':ranking.title});
  }

  place(question, excluded = -1) {
    const indices = this.laneUse.map((_,index)=>index).filter(index=>index!==excluded);
    const min = Math.min(...indices.map(index=>this.laneUse[index]));
    const answerIndex = shuffle(indices.filter(index=>this.laneUse[index]===min),this.random)[0];
    this.laneUse[answerIndex]++;
    const options = shuffle(question.options.filter(option=>option.entityId!==question.answer.entityId),this.random);
    options.splice(answerIndex,0,question.answer);
    return {...question,options,answerIndex};
  }

  retry(question) {
    return this.place(question,question.answerIndex);
  }
}
