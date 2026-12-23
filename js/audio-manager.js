import { config } from './config.js';

const effects = {
  count: [60], start: [64,72], move: [72], correct: [76,81], wrong: [54,48],
  combo: [72,76,79,84], course: [60,65,69], win: [72,76,79,84,88],
  lose: [64,60,57,48], stamp:[69,76,81], menu: [69]
};
const tracks = [
  {
    chords:[[50,57,62,65],[55,62,67,69],[57,64,69,72],[53,60,65,69]],
    melody:[74,0,77,79,81,0,79,77, 74,0,72,74,77,0,79,0, 81,0,84,81,79,0,77,0, 74,0,72,69,72,0,74,0, 77,0,79,81,84,0,81,79, 77,0,74,77,79,0,81,0, 84,0,81,79,77,0,74,0, 72,0,69,72,74,0,0,0],
    lead:'triangle', noteLength:.78
  },
  {
    chords:[[48,55,60,64],[53,60,65,69],[55,62,67,71],[48,55,60,64]],
    melody:[72,0,76,0,79,81,79,0, 77,0,76,72,69,0,72,0, 74,0,79,0,81,84,81,0, 79,76,74,0,72,0,0,0, 76,0,79,84,81,0,79,0, 77,0,81,79,76,0,72,0, 74,76,79,0,84,0,81,79, 76,0,74,0,72,0,0,0],
    lead:'sine', noteLength:1.05
  },
  {
    chords:[[45,52,57,60],[48,55,60,64],[50,57,62,65],[52,59,64,67]],
    melody:[69,0,72,74,76,0,72,0, 79,0,76,0,74,76,79,0, 77,0,81,79,77,0,74,0, 76,0,72,69,71,0,76,0, 69,72,76,0,79,0,76,72, 84,0,79,76,74,0,72,0, 77,0,74,77,81,0,79,0, 76,0,72,71,69,0,0,0],
    lead:'triangle', noteLength:.60
  }
];

export class AudioManager {
  constructor(settings) { this.settings = settings; this.trackIndex=0; this.step=0; }

  selectTrack(index) {
    this.stopMusic();
    if(!Number.isInteger(index))index=0;
    this.trackIndex=((index%tracks.length)+tracks.length)%tracks.length;
    this.step=0;
  }

  advanceTrack() { this.selectTrack(this.trackIndex+1); }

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
    const {chords,melody,lead,noteLength}=tracks[this.trackIndex];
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
        if (melody[this.step]) this.note(melody[this.step],this.next,tick*noteLength,.19,lead,this.bus);
        if (phase % 2 === 0) this.note(chord[phase===4?1:0]-12,this.next,tick*1.57,.25,'triangle',this.bus);
        if (phase === 2 || phase === 6) {
          this.note(chord[2],this.next,tick*.88,.065,'sine',this.bus);
          this.note(chord[3],this.next,tick*.85,.065,'sine',this.bus);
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
    if (reset) { this.step = 0; this.trackIndex=0; }
  }

  pause() {
    this.stopMusic();
    if (this.context?.state === 'running') this.context.suspend().catch(() => {});
  }
}

