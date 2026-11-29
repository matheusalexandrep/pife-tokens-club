const SOUND_KEY = "pife_club_sound_v1";

let audioCtx: AudioContext | null = null;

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

/**
 * Plays a light, percussive wooden-tick countdown alert (distinct from the melodic turn chimes)
 * during the final 15 seconds of a player's turn.
 */
export function playCountdownTick(secondsLeft: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.005;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const finalFive = secondsLeft <= 5;

  osc.type = "triangle";
  osc.frequency.setValueAtTime(finalFive ? 620 : 480, now);
  osc.frequency.exponentialRampToValueAtTime(finalFive ? 410 : 320, now + 0.055);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(finalFive ? 0.055 : 0.04, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.075);
}
