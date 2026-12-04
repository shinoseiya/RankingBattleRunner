export const config = Object.freeze({
  gateInterval: 3000, speed: 60, drawDistance: 180, laneMove: 145,
  correctEffect: 460, wrongEffect: 780, finishEffect: 1000, countdown: 3000,
  readableAfter: 420, courseQuota: 5, challengeQuota: 20, lives: 3,
  maxSequence: 3, tempo: 130, musicVolume: 0.24, effectsVolume: 0.55,
  importanceWeight: 0.32, weaknessWeight: 2, slowDecision: 1900,
  questionWeights: { highest: 1.2, specified_rank: 1.2, lowest: 1, reverse: 1.35, sequence: 1 }
});
export const modes = { time: 'タイムアタック', challenge: '分野別チャレンジ', endless: '総合エンドレス' };
export const difficulty = { 3: '初級', 4: '中級', 5: '上級' };
export const types = { highest: '上位比較', specified_rank: '順位指定', lowest: '下位比較', reverse: '逆引き', sequence: '連続順位' };

