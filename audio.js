/* Procedural Web Audio API synthesizer for JavaScript Racer: Arcade Edition.
 * 100% original MIT-licensed synthesis — zero external SFX audio files required.
 */
(function (global) {
  "use strict";

  function RacerAudio() {
    this.ctx = null;
    this.master = null;
    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineFilter = null;
    this.engineGain = null;
    this.rumbleGain = null;
    this.screechGain = null;
    this.noiseBuffer = null;
    this.started = false;
    this.sfxEnabled = true;
    this.currentGear = 1;
    this.lastWhooshAt = 0;
  }

  RacerAudio.prototype.init = function () {
    if (this.started) {
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(function () {});
      }
      return;
    }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return;
    try {
      var ctx = new AC();
      this.ctx = ctx;

      var master = ctx.createGain();
      master.gain.value = this.sfxEnabled ? 0.42 : 0;
      master.connect(ctx.destination);
      this.master = master;

      // Create reusable 2-second white noise buffer for rumble, tire screech, and crashes.
      var sampleRate = ctx.sampleRate || 44100;
      var bufLen = Math.floor(sampleRate * 2);
      var noiseBuf = ctx.createBuffer(1, bufLen, sampleRate);
      var data = noiseBuf.getChannelData(0);
      for (var i = 0; i < bufLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = noiseBuf;

      // 1. Dynamic arcade engine synthesizer (dual detuned sawtooth + triangle through lowpass)
      var engFilter = ctx.createBiquadFilter();
      engFilter.type = "lowpass";
      engFilter.frequency.value = 180;
      engFilter.Q.value = 2.6;

      var engGain = ctx.createGain();
      engGain.gain.value = 0.0001;

      var osc1 = ctx.createOscillator();
      osc1.type = "sawtooth";
      osc1.frequency.value = 55;

      var osc2 = ctx.createOscillator();
      osc2.type = "triangle";
      osc2.frequency.value = 110;

      var osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.45;

      osc1.connect(engFilter);
      osc2.connect(osc2Gain);
      osc2Gain.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = engFilter;
      this.engineGain = engGain;

      // 2. Off-road gravel rumble loop (low-passed noise)
      var rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = noiseBuf;
      rumbleSrc.loop = true;

      var rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = "lowpass";
      rumbleFilter.frequency.value = 210;
      rumbleFilter.Q.value = 1.2;

      var rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.0001;

      rumbleSrc.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(master);
      rumbleSrc.start();
      this.rumbleGain = rumbleGain;

      // 3. Tire screech loop (bandpass-filtered noise)
      var screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;

      var screechFilter = ctx.createBiquadFilter();
      screechFilter.type = "bandpass";
      screechFilter.frequency.value = 1480;
      screechFilter.Q.value = 7.5;

      var screechGain = ctx.createGain();
      screechGain.gain.value = 0.0001;

      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();
      this.screechGain = screechGain;

      this.started = true;
    } catch (e) {
      // Ignore if audio context is unavailable or blocked.
    }
  };

  RacerAudio.prototype.setEnabled = function (enabled) {
    this.sfxEnabled = !!enabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.sfxEnabled ? 0.42 : 0.0001, this.ctx.currentTime, 0.03);
    }
  };

  RacerAudio.prototype.silenceLoops = function () {
    if (!this.started || !this.ctx) return;
    var now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0.0001, now, 0.05);
    this.rumbleGain.gain.setTargetAtTime(0.0001, now, 0.04);
    this.screechGain.gain.setTargetAtTime(0.0001, now, 0.04);
  };

  /** Updates continuous engine rev, off-road rumble, and tire screech; returns { gear, rpm }. */
  RacerAudio.prototype.update = function (speedPercent, accelerating, braking, offRoad, cornerLoad, active) {
    var sp = Math.max(0, Math.min(1, speedPercent || 0));
    // Virtual 5-speed gearbox curve
    var gear = 1;
    var rpm = 0.12;
    if (sp < 0.2) {
      gear = 1;
      rpm = 0.18 + (sp / 0.2) * 0.82;
    } else if (sp < 0.42) {
      gear = 2;
      rpm = 0.36 + ((sp - 0.2) / 0.22) * 0.64;
    } else if (sp < 0.64) {
      gear = 3;
      rpm = 0.42 + ((sp - 0.42) / 0.22) * 0.58;
    } else if (sp < 0.84) {
      gear = 4;
      rpm = 0.48 + ((sp - 0.64) / 0.2) * 0.52;
    } else {
      gear = 5;
      rpm = 0.54 + ((sp - 0.84) / 0.16) * 0.46;
    }
    this.currentGear = gear;

    if (!this.started || !this.ctx || !active || !this.sfxEnabled) {
      this.silenceLoops();
      return { gear: gear, rpm: rpm };
    }

    var now = this.ctx.currentTime;
    var baseFreq = 44 + rpm * 126 + (gear - 1) * 14;
    var cutoff = 160 + rpm * 720 + (accelerating ? 260 : 0);
    var vol = (0.045 + sp * 0.095 + (accelerating ? 0.045 : 0)) * (braking ? 0.85 : 1);

    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.045);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.995, now, 0.045);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.05);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.05);

    var rumbleTarget = offRoad && sp > 0.04 ? Math.min(0.28, 0.08 + sp * 0.22) : 0.0001;
    this.rumbleGain.gain.setTargetAtTime(rumbleTarget, now, 0.04);

    var screechTarget = !offRoad && sp > 0.58 && cornerLoad > 0.55
      ? Math.min(0.085, (cornerLoad - 0.55) * 0.18 * sp)
      : 0.0001;
    this.screechGain.gain.setTargetAtTime(screechTarget, now, 0.04);

    return { gear: gear, rpm: rpm };
  };

  RacerAudio.prototype.playCrash = function (intensity) {
    if (!this.started || !this.ctx || !this.sfxEnabled) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var amp = Math.max(0.35, Math.min(1, intensity || 0.75));

    // Low punchy impact thud
    var osc = ctx.createOscillator();
    var oscGain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(145 * amp + 35, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.24);
    oscGain.gain.setValueAtTime(0.55 * amp, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(oscGain);
    oscGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.28);

    // Metallic crunch burst
    if (this.noiseBuffer) {
      var src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      var filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1050, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.28);
      filter.Q.value = 1.4;
      var nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.42 * amp, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.master);
      src.start(now);
      src.stop(now + 0.32);
    }
  };

  RacerAudio.prototype.playWhoosh = function () {
    if (!this.started || !this.ctx || !this.sfxEnabled || !this.noiseBuffer) return;
    var nowMs = Date.now();
    if (nowMs - this.lastWhooshAt < 550) return;
    this.lastWhooshAt = nowMs;

    var ctx = this.ctx;
    var now = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    var filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1150, now + 0.08);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.24);
    filter.Q.value = 2.0;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + 0.27);
  };

  RacerAudio.prototype.playStart = function () {
    if (!this.started || !this.ctx || !this.sfxEnabled) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var notes = [330, 440, 660];
    for (var i = 0; i < notes.length; i++) {
      var t = now + i * 0.065;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.15);
    }
  };

  RacerAudio.prototype.playLap = function (isBest) {
    if (!this.started || !this.ctx || !this.sfxEnabled) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var notes = isBest ? [523.25, 659.25, 783.99, 987.77, 1046.5] : [523.25, 659.25, 783.99];
    for (var i = 0; i < notes.length; i++) {
      var t = now + i * 0.08;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = isBest ? "sawtooth" : "triangle";
      var filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 2200;
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (i === notes.length - 1 ? 0.36 : 0.16));
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  };

  global.RacerAudio = RacerAudio;
})(window);
