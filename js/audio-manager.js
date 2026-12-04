import { config } from './config.js';

const effects = {
  count: [60], start: [64,72], move: [72], correct: [76,81], wrong: [54,48],
  combo: [72,76,79,84], course: [60,65,69], win: [72,76,79,84,88],
  lose: [64,60,57,48], menu: [69]
};
const chords = [[48,55,60,64],[45,52,57,60],[41,48,53,57],[43,50,55,59]];
const melody = [
  72,0,76,79,76,0,74,76, 72,0,69,72,76,0,74,72,
  69,0,72,77,76,0,72,69, 71,0,74,79,77,0,74,71,
  72,0,76,79,84,0,79,76, 81,0,76,74,72,0,69,72,
  77,0,76,72,69,0,72,77, 74,0,71,74,79,0,74,71
];

export class AudioManager {
  constructor(settings) { this.settings = settings; }

  unlock() {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Context) return;
    if (!this.context) this.context = new Context();
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  note(midi, at, length, level, waveform, output) {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.value = 440 * 2 ** ((midi-69)/12);
    gain.gain.setValueAtTime(.0001,at);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0002,level),at+.012);
    gain.gain.exponentialRampToValueAtTime(.0001,at+length);
    oscillator.connect(gain).connect(output);
    oscillator.start(at);
    oscillator.stop(at+length+.01);
  }

  sound(name) {
    if (!this.context || !this.settings.effects || !this.settings.effectsVolume) return;
    const start = this.context.currentTime+.012;
    effects[name]?.forEach((note,index) => this.note(note,start+index*.084,name==='move'?.048:.15,this.settings.effectsVolume*.15,'triangle',this.context.destination));
  }

  startMusic() {
    if (this.loop || !this.context || !this.settings.music || !this.settings.musicVolume) return;
    const tick = 60/config.tempo/2;
    this.bus = this.context.createGain();
    this.bus.gain.value = this.settings.musicVolume;
    this.bus.connect(this.context.destination);
    this.next = this.context.currentTime+.035;
    this.step ??= 0;
    const schedule = () => {
      if (this.context.state !== 'running') return;
      while (this.next < this.context.currentTime+.12) {
        if (this.next < this.context.currentTime-.15) this.next = this.context.currentTime+.025;
        const chord = chords[Math.floor(this.step/8)%chords.length];
        const phase = this.step % 8;
        if (melody[this.step]) this.note(melody[this.step],this.next,tick*.78,.19,'triangle',this.bus);
        if (phase % 2 === 0) this.note(chord[phase===4?1:0]-12,this.next,tick*1.57,.25,'triangle',this.bus);
        if (phase === 2 || phase === 6) {
          this.note(chord[2],this.next,tick*.88,.065,'square',this.bus);
          this.note(chord[3],this.next,tick*.85,.065,'square',this.bus);
        }
        this.next += tick;
        this.step = (this.step+1)%melody.length;
      }
    };
    schedule();
    this.loop = setInterval(schedule,45);
  }

  stopMusic(reset = false) {
    clearInterval(this.loop);
    this.loop = null;
    this.bus?.disconnect();
    this.bus = null;
    if (reset) this.step = 0;
  }

  pause() {
    this.stopMusic();
    if (this.context?.state === 'running') this.context.suspend().catch(() => {});
  }
}

