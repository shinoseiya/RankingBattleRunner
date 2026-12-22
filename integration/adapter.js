import { NakamaGame } from './nakama-sdk.js';

export const gameCode = 'ranking-battle-runner';
export const gameVersion = '1.0.0';
export const bbsOrigin = 'https://bbs-aruka-proxy.seiya-shino.workers.dev';
export const bbsModes = Object.freeze({time:'time-attack',challenge:'category-challenge'});
const integerWithinLimit = number=>Number.isInteger(number) && number>=0 && number<=10000;

export function completionPayload(game,target) {
  const mode = bbsModes[game.mode];
  if (!mode || game.phase!=='finished' || !Number.isInteger(target) || target<=0 ||
      game.total!==target || game.correct!==target) return null;
  const correct = game.correct;
  const incorrect = game.wrong;
  const count = correct+incorrect;
  const seconds = Math.floor(game.elapsed/1000);
  if (![count,correct,incorrect,seconds,target].every(integerWithinLimit) ||
      game.attempts.length!==count || ![3,4,5].includes(game.lanes)) return null;
  const metadata = Object.freeze({
    completed_units:correct, target_units:target, course_completed:true,
    study_scope:game.scopeId, ...(game.mode==='challenge'?{category_id:game.categories[0].id}:{}),
    record_time_ms:game.elapsed,
    first_correct_count:game.attempts.filter(attempt=>attempt.first && attempt.correct).length,
    retry_count:game.attempts.filter(attempt=>!attempt.first).length,
    master_version:game.version, curriculum_version:game.curriculumVersion, score_type:'none',
    ...(game.questionType?{question_type:game.questionType,route_id:game.routeId,rules_version:game.rulesVersion,selected_grade:game.selectedGrade}: {})
  });
  if (new TextEncoder().encode(JSON.stringify(metadata)).length>2048) return null;
  return Object.freeze({
    completed:true, score:0, question_count:count, correct_count:correct,
    incorrect_count:incorrect, duration_seconds:seconds, difficulty:'level-'+game.lanes, mode, metadata
  });
}

export function createNakamaAdapter({initialize=NakamaGame.init, changed=()=>{}}={}) {
  let sdk;
  let launch = 'standalone';
  let returnUrl = null;
  let session = 'standalone';
  let reportState = 'idle';
  let startMode, target, payload, receipt;
  let test = false;
  try {
    sdk = initialize({gameCode,gameVersion,allowedBbsOrigins:[bbsOrigin]});
    if (sdk.isLinked) {
      const url = new URL(sdk.getReturnUrl());
      if (url.origin!==bbsOrigin || url.username || url.password) throw new Error('Invalid return origin');
      launch = 'linked';
      returnUrl = url.href;
      session = 'ready';
    }
  } catch {
    launch = 'invalid';
    returnUrl = bbsOrigin+'/';
    session = 'start-error';
    sdk = null;
  }

  function consume(keepForReporting=false) {
    session = 'used';
    if (!keepForReporting) sdk = null;
    changed();
  }

  async function start(mode,requiredUnits,{practice=false}={}) {
    if (session==='starting' || session==='started') return 'blocked';
    if (practice || !bbsModes[mode] || session==='standalone' || session==='used') return 'local';
    if (session!=='ready' || sdk?.state!=='ready') return 'blocked';
    session = 'starting';
    changed();
    try {
      const response = await sdk.start();
      if (sdk.state!=='started' || typeof response?.token!=='string' || !response.token) {
        throw new Error('Start did not complete');
      }
      test = response?.test===true;
      startMode = mode;
      target = requiredUnits;
      session = 'started';
      changed();
      return 'linked';
    } catch {
      sdk = null;
      session = 'start-error';
      changed();
      return 'blocked';
    }
  }

  async function send() {
    if (!payload || sdk?.state!=='started' || !['idle','retryable'].includes(reportState)) return;
    reportState = 'sending';
    changed();
    try {
      receipt = await sdk.complete(payload);
      if (receipt?.ok!==true) throw new Error('Completion not accepted');
      test ||= receipt.test===true;
      reportState = 'sent';
      sdk = null;
    } catch (error) {
      const retryable = error?.retryable===true && sdk.state==='started';
      reportState = retryable ? 'retryable' : sdk.state==='expired' ? 'expired' : 'failed';
      if (!retryable) sdk = null;
    }
    changed();
  }

  function finish(game) {
    if (session!=='started' || game.mode!==startMode) return;
    payload = completionPayload(game,target);
    if (!payload) {
      reportState = 'failed';
      consume();
      return;
    }
    consume(true);
    return send();
  }

  return {
    get launch() { return launch; },
    get returnUrl() { return returnUrl; },
    get session() { return session; },
    get reportState() { return reportState; },
    get receipt() { return receipt; },
    get test() { return test; },
    get pending() { return reportState==='sending' || reportState==='retryable'; },
    start, finish,
    retry() { if (reportState==='retryable') return send(); },
    abandon() { if (session==='started') consume(); },
    continueLocally() { if (session==='start-error') consume(); }
  };
}
