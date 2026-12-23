import { Game } from './game-engine.js';
import { answerInterval, config } from './config.js';
import { Scheduler, arrival, nextCheckpoint, scored, basicEligible, basicQuestion, eligible, displayed } from './travel.js';

export const travelTarget=(mode,categories)=>mode==='endless'?Infinity:categories.length*config.courseQuota;
export class TravelGame extends Game {
  constructor(options) {
    // Reuse the existing frame-independent timer, keyboard movement and pause implementation.
    // The legacy constructor needs a ranking category, so initialize it with an empty shell.
    super({...options, categories:[], mode:'time', gateInterval:answerInterval(options.questionType)});
    Object.assign(this,options);
    this.categories=options.categories;
    this.total=travelTarget(this.mode,this.categories);
    this.playMode={time:'time_attack',challenge:'category_challenge',endless:'endless'}[this.mode];
    this.selectedGrade=this.scope.level<2?4:this.scope.level+3;
    this.batchQuota=config.courseQuota;
    this.lives=Infinity;
    this.quota=new Map(this.categories.map(c=>[c.id,0]));
    this.scheduler=new Scheduler(options);
    this.category=this.categories[0];
    this.question=null;
    this.sessionIds=new Set();
    this.setQuestion();
  }
  setQuestion() {
    if(!this.scheduler) return;
    const preferred=this.categories.filter(c=>this.mode==='endless'||this.quota.get(c.id)<this.batchQuota);
    if(this.mode!=='endless') preferred.sort((a,b)=>this.quota.get(a.id)-this.quota.get(b.id));
    if(this.mode==='endless'&&this.batchCorrect<this.batchQuota) preferred.sort((a,b)=>Number(b===this.category)-Number(a===this.category));
    if(this.mode==='endless'&&this.batchCorrect>=this.batchQuota) {
      preferred.sort((a,b)=>Number(a===this.category)-Number(b===this.category));
      this.batchCorrect=0;
    }
    this.hard=(this.correct+1)%this.batchQuota===0;
    const checkpoint=nextCheckpoint(this.travel,this.routeId,this.journey);
    const q=this.scheduler.next(preferred,checkpoint,this.hard);
    if(!q) {
      this.exhausted=true;
      this.phase='finished';
      if(this.question) this.emit('finish',false);
      return;
    }
    const previous=this.category;
    this.question=q;
    this.category=this.categories.find(c=>c.id===q.categoryId);
    if(previous!==this.category) this.emit('course',this.category);
    this.decision=null;
    this.retrying=false;
    this.sessionIds.add(q.questionId);
    this.persist();
  }
  crossGate() {
    const q=this.question;
    const selected=q.options[this.selected];
    const correct=selected.entityId===q.correctOptionId;
    this.attempts.push({categoryId:this.category.id,rankingId:q.ranking.id,rankingIds:q.relatedRankingIds??[q.ranking.id],
      type:q.type,questionType:q.questionType,correct,first:!this.retrying,decision:this.decision,date:new Date().toISOString()});
    scored(this.history,q,selected,correct);
    this.emit(correct?'correct':'wrong',{question:q,lane:this.selected,correct,time:this.elapsed});
    if(correct) {
      this.correct++; this.batchCorrect++; this.combo++;
      this.quota.set(this.category.id,this.quota.get(this.category.id)+1);
      this.maxCombo=Math.max(this.maxCombo,this.combo);
      if(this.hard) {
        this.lastArrival=arrival(this.travel,this.routeId,this.journey);
        if(this.lastArrival) this.emit('stamp',this.lastArrival);
      }
    } else {
      this.wrong++; this.combo=0;
      this.misses.push({question:q,selected});
      // Repeat the same fact with the correct option in a different lane until it is learned.
      this.question=this.scheduler.generator.retry(q);
      this.decision=null;
      this.retrying=true;
      displayed(this.history,this.question);
      this.persist();
      return;
    }
    this.persist();
    if(correct&&this.hard&&this.lastArrival) {
      this.pendingCheckpoint=this.lastArrival;
      this.phase='checkpoint';
      return;
    }
    if(this.correct===this.total) { this.phase='finished'; this.emit('finish',true); return; }
    this.setQuestion();
  }
  update(timestamp) {
    if(this.phase==='checkpoint') return;
    super.update(timestamp);
  }
  resumeCheckpoint(timestamp) {
    if(this.phase!=='checkpoint') return;
    if(this.correct===this.total) {this.phase='finished';this.emit('finish',true);return;}
    this.phase='running'; this.launchAt=timestamp-this.elapsed; this.lastArrival=null;
    this.setQuestion();
  }
  optionalQuestion() {
    const point=this.pendingCheckpoint;
    if(!point) return null;
    const grade=this.scope.level<2?4:this.scope.level+3;
    const options=this.travel.basic.questions.filter(q=>basicEligible(q,grade,this.routeId,this.lanes,'optional_route_quiz')&&
      (q.checkpointId===point.checkpointId||q.physicalPlaceId===point.physicalPlaceId||q.routeId===this.routeId))
      .map(q=>basicQuestion(q,this.lanes,this.random,this.travel)).filter(q=>eligible(this.history,q));
    options.sort((a,b)=>Number(b.checkpointId===point.checkpointId)-Number(a.checkpointId===point.checkpointId));
    const q=options[0];
    if(q) {displayed(this.history,q);this.persist();}
    return q??null;
  }
  scoreOptional(q,lane) {
    const selected=q.options[lane];
    if(!selected||this.optionalScored===q.questionId) return false;
    this.optionalScored=q.questionId;
    const correct=selected.entityId===q.correctOptionId;
    scored(this.history,q,selected,correct);
    if(correct) this.journey.bonus[this.pendingCheckpoint.stampId]=q.knowledgeId;
    this.persist();
    return correct;
  }
  end(timestamp) {
    this.update(timestamp);
    if(this.phase==='finished') return;
    this.phase='finished'; this.emit('finish',this.mode==='endless');
  }
}
