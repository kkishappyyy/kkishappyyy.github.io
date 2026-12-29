(function (global) {
  'use strict';

  // CC98 原版翻牌音效映射（未采集到的高稀档位自动回退到合成音效）
  const CC98_AUDIO_MAP = {
    N: 'https://card.cc98.org/Audio/yamwmmru.mp3',
    R: 'https://card.cc98.org/Audio/0qt1drqp.mp3',
    SR: 'https://card.cc98.org/Audio/tzepa4w1.mp3',
    SSR: '',
    Mystery: '',
    Activity: '',
  };

  class SoundFX {
    constructor() {
      this.enabled = true;
      this.ctx = null;
      this.audioMap = { ...CC98_AUDIO_MAP };
    }

    _ensureCtx() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _tone(freq, duration, type = 'sine', gainVal = 0.06, delay = 0) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    _playSynthFlip(rarity) {
      if (rarity === 'Mystery') {
        this._tone(523.25, 0.25, 'sine', 0.07, 0);
        this._tone(783.99, 0.28, 'sine', 0.07, 0.08);
        this._tone(1046.5, 0.4, 'triangle', 0.08, 0.16);
      } else if (rarity === 'SSR' || rarity === 'Activity') {
        this._tone(587.33, 0.18, 'triangle', 0.06, 0);
        this._tone(880, 0.28, 'sine', 0.07, 0.08);
      } else if (rarity === 'SR') {
        this._tone(523.25, 0.16, 'sine', 0.05, 0);
        this._tone(659.25, 0.2, 'sine', 0.05, 0.06);
      } else {
        this._tone(360, 0.08, 'sine', 0.03, 0);
      }
    }

    playTear() {
      if (!this.enabled) return;
      this._tone(240, 0.09, 'triangle', 0.05, 0);
      this._tone(420, 0.12, 'triangle', 0.05, 0.06);
      this._tone(660, 0.16, 'sine', 0.04, 0.12);
    }

    playFlip(rarity) {
      if (!this.enabled) return;
      const url = this.audioMap[rarity];
      if (!url) {
        this._playSynthFlip(rarity);
        return;
      }

      try {
        const audio = new Audio(url);
        audio.volume = 0.8;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => this._playSynthFlip(rarity));
        }
      } catch {
        this._playSynthFlip(rarity);
      }
    }
  }

  global.SoundFX = new SoundFX();
})(window);
