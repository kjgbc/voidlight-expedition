// audio.js — Voidlight Expedition synthesised sound effects.
// WebAudio only, no audio files, no network. All methods are safe no-ops
// when there is no AudioContext (e.g. headless / non-browser environments).

// createAudio() -> { ensure(), setMuted(m), thrust(on), blip(), chord(),
//                    warn(), dock() }
//
// - ensure(): lazily creates (and resumes) the AudioContext. Call it from a
//   user gesture; browsers block audio before one.
// - thrust(on): start/stop the low engine drone.
// - blip(): short rising sine for sampling ticks.
// - chord(): three-note discovery chord.
// - warn(): short square-wave warning beep.
// - dock(): pleasant two-note docking chime.
// - setMuted(m): mutes everything (master gain -> 0); thrust keeps its
//   on/off state so unmuting resumes the drone if it was on.

export function createAudio() {
  let ctx = null;
  let master = null;
  let muted = false;
  let thrustNodes = null; // { osc, osc2, gain }

  function ac() {
    if (ctx) return ctx;
    if (typeof window === 'undefined') return null;
    const AC =
      window.AudioContext ||
      window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ctx.destination);
    } catch (e) {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function ensure() {
    const c = ac();
    if (c && c.state === 'suspended') {
      // Must be called from a user gesture to succeed; failure is silent.
      c.resume().catch(() => {});
    }
    return c;
  }

  function setMuted(m) {
    muted = !!m;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.02);
    }
  }

  // Short enveloped tone helper. Returns false when audio is unavailable.
  function tone({ type, from, to, dur, vol, when }) {
    const c = ac();
    if (!c || !master || muted) return false;
    const t0 = c.currentTime + (when || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(from, t0);
    if (to != null && to !== from) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
    }
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol || 0.2, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    return true;
  }

  function thrust(on) {
    const c = ac();
    if (!c || !master) return;
    if (on) {
      if (thrustNodes) return;
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 52;
      const osc2 = c.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.value = 104;
      const gain = c.createGain();
      gain.gain.setValueAtTime(0, c.currentTime);
      gain.gain.setTargetAtTime(muted ? 0 : 0.12, c.currentTime, 0.08);
      // Gentle low-pass so the drone rumbles instead of buzzing.
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      osc.start();
      osc2.start();
      thrustNodes = { osc, osc2, gain, filter };
    } else if (thrustNodes) {
      const nodes = thrustNodes;
      thrustNodes = null;
      nodes.gain.gain.setTargetAtTime(0, c.currentTime, 0.06);
      const stopAt = c.currentTime + 0.4;
      try {
        nodes.osc.stop(stopAt);
        nodes.osc2.stop(stopAt);
      } catch (e) {
        // Already stopped; nothing to do.
      }
    }
  }

  // Sampling tick: short sine rising 880 -> 1320 Hz.
  function blip() {
    tone({ type: 'sine', from: 880, to: 1320, dur: 0.12, vol: 0.18 });
  }

  // Discovery chord: C5 + E5 + G5, staggered, ~0.9 s.
  function chord() {
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((f, i) => {
      tone({ type: 'triangle', from: f, to: f, dur: 0.7, vol: 0.16, when: i * 0.09 });
    });
  }

  // Warning: two short square-wave beeps at 220 Hz.
  function warn() {
    tone({ type: 'square', from: 220, to: 220, dur: 0.14, vol: 0.12 });
    tone({ type: 'square', from: 220, to: 196, dur: 0.14, vol: 0.12, when: 0.18 });
  }

  // Docking success: A4 -> E5, warm and resolved.
  function dock() {
    tone({ type: 'sine', from: 440, to: 440, dur: 0.35, vol: 0.2 });
    tone({ type: 'sine', from: 659.25, to: 659.25, dur: 0.55, vol: 0.2, when: 0.16 });
  }

  return { ensure, setMuted, thrust, blip, chord, warn, dock };
}
