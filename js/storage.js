import { config } from './config.js';

const key = 'ranking-battle-runner.v1';
export const defaults = { music:true, effects:true, musicVolume:config.musicVolume, effectsVolume:config.effectsVolume, weakness:true,
  scopeId:'grade4-first', lanes:3 };

export function loadStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    return { settings: { ...defaults, ...saved.settings }, versions: saved.versions ?? {} };
  } catch {
    return { settings: { ...defaults }, versions: {} };
  }
}

export function saveStore(store) {
  try { localStorage.setItem(key,JSON.stringify(store)); return true; }
  catch { return false; }
}

export const blank = () => ({ seen:0, right:0, first:0, firstRight:0, decisionTotal:0, decisionCount:0, last:null });
const getGroup = (group,id) => Object.hasOwn(group,id) ? group[id] : (group[id] = blank());

export function accumulate(group, attempt) {
  group.seen++;
  group.right += Number(attempt.correct);
  group.first += Number(attempt.first);
  group.firstRight += Number(attempt.first && attempt.correct);
  if (Number.isFinite(attempt.decision)) {
    group.decisionTotal += attempt.decision;
    group.decisionCount++;
  }
  group.last = attempt.date;
}

export function runSummary(game) {
  const total = blank(), categories = {};
  for (const attempt of game.attempts) {
    accumulate(total,attempt);
    accumulate(getGroup(categories,attempt.categoryId),attempt);
  }
  return { total, categories };
}

export function getVersion(store, version) {
  return store.versions[version] ??= { count:0, total:blank(), categories:{}, rankings:{}, types:{}, bests:{}, streak:0, maxCombo:0 };
}

export function conditionKey(game) {
  const base = [game.mode,game.lanes,game.categories.map(category=>category.id),Number.isFinite(game.total)?game.total:config.lives,config.gateInterval];
  return JSON.stringify(game.scopeId ? [...base,game.scopeId,game.curriculumVersion,game.rulesVersion] : base);
}

export function recordRun(store, game, complete) {
  const version = getVersion(store,game.version);
  const condition = conditionKey(game);
  const previous = version.bests[condition] ?? null;
  const score = game.mode === 'endless' ? game.correct : game.elapsed;
  const improved = complete && (previous === null || (game.mode === 'endless' ? score > previous : score < previous));
  if (improved) version.bests[condition] = score;
  if (game.attempts.length || complete) {
    version.count++;
    version.streak = game.combo;
    version.maxCombo = Math.max(version.maxCombo,game.maxCombo);
    let graded, scope;
    if (game.scopeId) {
      version.conditions ??= {};
      version.scopes ??= {};
      const scopeKey = JSON.stringify([game.scopeId,game.curriculumVersion,game.rulesVersion]);
      scope = version.scopes[scopeKey] ??= { count:0,total:blank() };
      graded = version.conditions[condition] ??= {
        mode:game.mode,scopeId:game.scopeId,lanes:game.lanes,categoryIds:game.categories.map(category=>category.id),
        requiredClears:Number.isFinite(game.total)?game.total:null,initialLives:game.mode==='endless'?config.lives:null,
        masterVersion:game.version,curriculumVersion:game.curriculumVersion,rulesVersion:game.rulesVersion,
        gateInterval:config.gateInterval,count:0,total:blank(),maxCombo:0
      };
      scope.count++;
      graded.count++;
      graded.maxCombo = Math.max(graded.maxCombo,game.maxCombo);
      graded.lastRun = { completed:complete,time:game.elapsed,clears:game.correct,incorrect:game.wrong,
        accuracy:game.attempts.length ? game.correct/game.attempts.length : null,maxCombo:game.maxCombo };
    }
    for (const attempt of game.attempts) {
      accumulate(version.total,attempt);
      accumulate(getGroup(version.categories,attempt.categoryId),attempt);
      accumulate(getGroup(version.rankings,attempt.rankingId),attempt);
      accumulate(getGroup(version.types,attempt.type),attempt);
      if (graded) {
        accumulate(graded.total,attempt);
        accumulate(scope.total,attempt);
      }
    }
  }
  return { previous, best:version.bests[condition] ?? null, improved, score, saved:saveStore(store) };
}

export function weakness(stat) {
  if (!stat?.seen) return 0;
  const slow = stat.decisionCount ? Math.max(0,stat.decisionTotal/stat.decisionCount/config.slowDecision-1) : 0;
  return (1-stat.right/stat.seen)+Math.min(.5,slow);
}

