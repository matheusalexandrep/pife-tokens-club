const SOUND_KEY = "pife_club_sound_v1";

let audioCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  return audioCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.25);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

export function isSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SOUND_KEY, enabled ? "on" : "off");
  } catch {
    // Ignore storage write failures.
  }
}

export function unlockTurnAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
}

function playSoftNote(
  ctx: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  peakGain: number,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

function playBellVoice(
  ctx: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  peakGain: number,
) {
  const fundamental = ctx.createOscillator();
  const overtone = ctx.createOscillator();
  const fundGain = ctx.createGain();
  const overGain = ctx.createGain();

  fundamental.type = "sine";
  fundamental.frequency.setValueAtTime(freq, startAt);

  overtone.type = "triangle";
  overtone.frequency.setValueAtTime(freq * 2, startAt);

  fundGain.gain.setValueAtTime(0.0001, startAt);
  fundGain.gain.linearRampToValueAtTime(peakGain, startAt + 0.012);
  fundGain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  overGain.gain.setValueAtTime(0.0001, startAt);
  overGain.gain.linearRampToValueAtTime(peakGain * 0.28, startAt + 0.008);
  overGain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration * 0.65);

  fundamental.connect(fundGain);
  overtone.connect(overGain);
  fundGain.connect(ctx.destination);
  overGain.connect(ctx.destination);

  fundamental.start(startAt);
  overtone.start(startAt);
  fundamental.stop(startAt + duration + 0.02);
  overtone.stop(startAt + duration + 0.02);
}

/**
 * Plays a crisp, unmistakable harmonic bell motif when it becomes the player's turn.
 * Distinct from the steal-win chime and the percussive 15s countdown ticks.
 */
export function playMyTurnAlert(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.01;
  // Bright rising bell triad: D5 -> F#5 -> A5 + D6 shimmer
  playBellVoice(ctx, 587.33, now, 0.22, 0.085);
  playBellVoice(ctx, 739.99, now + 0.11, 0.24, 0.09);
  playBellVoice(ctx, 880.0, now + 0.22, 0.36, 0.095);
  playBellVoice(ctx, 1174.66, now + 0.24, 0.4, 0.06);
}

/**
 * Plays a gentle, low-volume chime (used for steal-win alerts).
 */
export function playTurnChime(urgent = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.01;
  if (urgent) {
    // Slightly brighter 3-note chime when the discard pile can win immediately out of turn
    playSoftNote(ctx, 659.25, now, 0.16, 0.07);
    playSoftNote(ctx, 783.99, now + 0.09, 0.18, 0.075);
    playSoftNote(ctx, 1046.5, now + 0.18, 0.28, 0.08);
  } else {
    playMyTurnAlert();
  }
}

function playUrgentPulse(
  ctx: AudioContext,
  freq: number,
  endFreq: number,
  startAt: number,
  duration: number,
  peakGain: number,
  aggressive: boolean,
) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = aggressive ? "sawtooth" : "triangle";
  osc.frequency.setValueAtTime(freq, startAt);
  osc.frequency.exponentialRampToValueAtTime(endFreq, startAt + duration);

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(aggressive ? 2400 : 1400, startAt);
  filter.Q.setValueAtTime(aggressive ? 2.8 : 1.2, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.015);
}

/**
 * Plays a countdown alert during the final 15 seconds of a player's turn:
 * - 15s..11s: light percussive wooden-tick
 * - 10s..1s: progressively more aggressive, urgent double-pulse alarm
 */
export function playCountdownTick(secondsLeft: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.005;

  if (secondsLeft > 10) {
    // 15s..11s: gentle wooden tick
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.055);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.04, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
    return;
  }

  // 10s..1s: aggressive escalating urgent pulse
  const clamped = Math.max(1, Math.min(10, secondsLeft));
  const intensity = (11 - clamped) / 10; // 0.1 at 10s -> 1.0 at 1s
  const baseFreq = 720 + intensity * 360;
  const endFreq = baseFreq * 0.72;
  const peak = 0.085 + intensity * 0.055; // 0.09 -> 0.14
  const isFinalFive = clamped <= 5;

  // Primary sharp pulse
  playUrgentPulse(ctx, baseFreq, endFreq, now, isFinalFive ? 0.09 : 0.075, peak, true);

  // Urgent second beat inside the same second (faster and punchier as time runs out)
  const echoDelay = isFinalFive ? 0.13 : 0.17;
  playUrgentPulse(
    ctx,
    baseFreq * (isFinalFive ? 1.18 : 1.08),
    endFreq * 1.05,
    now + echoDelay,
    isFinalFive ? 0.095 : 0.07,
    peak * (isFinalFive ? 0.95 : 0.72),
    true,
  );
}

/**
 * Plays a realistic cardstock slide/swish sound when drawing from the deck or discard pile.
 */
export function playCardDrawSound(subtle = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.004;
  const scale = subtle ? 0.52 : 1;

  // Crisp paper slide (bandpass noise sweeping upward)
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.setValueAtTime(1.6, now);
  filter.frequency.setValueAtTime(1350, now);
  filter.frequency.exponentialRampToValueAtTime(2900, now + 0.095);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.11 * scale, now + 0.016);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + 0.115);

  // Subtle cardstock edge flick at the end of the pull
  const flick = ctx.createOscillator();
  const flickGain = ctx.createGain();
  flick.type = "triangle";
  flick.frequency.setValueAtTime(340, now + 0.055);
  flick.frequency.exponentialRampToValueAtTime(150, now + 0.095);

  flickGain.gain.setValueAtTime(0.0001, now + 0.055);
  flickGain.gain.linearRampToValueAtTime(0.032 * scale, now + 0.062);
  flickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

  flick.connect(flickGain);
  flickGain.connect(ctx.destination);
  flick.start(now + 0.055);
  flick.stop(now + 0.105);
}

/**
 * Plays a realistic cardstock snap & soft felt thump when discarding a card onto the table.
 */
export function playCardDiscardSound(subtle = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.004;
  const scale = subtle ? 0.55 : 1;

  // Quick air-whoosh + crisp paper snap on impact
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.setValueAtTime(1.1, now);
  filter.frequency.setValueAtTime(2200, now);
  filter.frequency.exponentialRampToValueAtTime(750, now + 0.075);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, now);
  noiseGain.gain.linearRampToValueAtTime(0.13 * scale, now + 0.01);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

  src.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(ctx.destination);
  src.start(now);
  src.stop(now + 0.09);

  // Soft low-mid felt table tap
  const thump = ctx.createOscillator();
  const thumpGain = ctx.createGain();
  thump.type = "sine";
  thump.frequency.setValueAtTime(185, now + 0.012);
  thump.frequency.exponentialRampToValueAtTime(68, now + 0.072);

  thumpGain.gain.setValueAtTime(0.0001, now + 0.012);
  thumpGain.gain.linearRampToValueAtTime(0.075 * scale, now + 0.019);
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.078);

  thump.connect(thumpGain);
  thumpGain.connect(ctx.destination);
  thump.start(now + 0.012);
  thump.stop(now + 0.085);
}

/**
 * Plays a crisp ceramic poker chip clink when betting, calling, or raising.
 */
export function playChipSound(heavy = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.004;
  const hits = heavy ? [0, 0.042, 0.088] : [0, 0.036];

  hits.forEach((delay, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    const startFreq = (heavy ? 2450 : 2800) + idx * 320;
    osc.frequency.setValueAtTime(startFreq, now + delay);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.62, now + delay + 0.055);

    gain.gain.setValueAtTime(0.0001, now + delay);
    gain.gain.linearRampToValueAtTime(heavy ? 0.075 : 0.055, now + delay + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + 0.075);
  });
}

/**
 * Plays a warm celebratory triad when winning a poker pot at Showdown.
 */
export function playShowdownWinSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.01;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    const start = now + idx * 0.075;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.085, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.36);
  });
}
