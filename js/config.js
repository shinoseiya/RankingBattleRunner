export const config = Object.freeze({
  gateInterval: 6000, basicGateInterval: 10000, speed: 60, drawDistance: 180, laneMove: 145,
  correctEffect: 460, wrongEffect: 780, finishEffect: 1000, countdown: 3000,
  readableAfter: 420, courseQuota: 5, challengeQuota: 20, lives: 3,
  maxSequence: 3, tempo: 130, musicVolume: 0.24, effectsVolume: 0.55,
  importanceWeight: 0.32, weaknessWeight: 2, slowDecision: 3800, basicSlowDecision: 6500, examRankLimit: 5, rulesVersion: '2.0.0',
  questionWeights: { highest: 35, specified_rank: 25, lowest: 10, reverse: 15, sequence: 15 }
});
export const answerInterval = questionType => questionType==='basic_knowledge'?config.basicGateInterval:config.gateInterval;
export const modes = { time: 'タイムアタック', challenge: '分野別チャレンジ', endless: '総合エンドレス' };
export const difficulty = { 3: '初級', 4: '中級', 5: '上級' };
export const types = { highest: '上位比較', specified_rank: '順位指定', lowest: '下位比較', reverse: '逆引き', sequence: '連続順位' };
export const studyScopes = [
  {id:'grade4-first',label:'小4前期',title:'日本のすがた・自然地理',rankCap:3},
  {id:'grade4-second',label:'小4後期',title:'日本の自然・農業',rankCap:3},
  {id:'grade5',label:'小5',title:'日本の地理・産業',rankCap:5},
  {id:'grade6',label:'小6',title:'中学入試・総合',rankCap:5}
];
export const scopeLabel = id => studyScopes.find(scope=>scope.id===id)?.label ?? '旧仕様';

