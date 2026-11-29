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

/**
 * Plays a gentle, low-volume two-note chime when it becomes the player's turn.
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
    // Soft warm two-note chime (E5 -> A5)
    playSoftNote(ctx, 659.25, now, 0.18, 0.065);
    playSoftNote(ctx, 880.0, now + 0.1, 0.26, 0.075);
  }
}
