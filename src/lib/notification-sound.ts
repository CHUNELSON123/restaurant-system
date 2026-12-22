let audioContext: AudioContext | null = null;

type BrowserWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;

  if (audioContext && audioContext.state !== "closed") return audioContext;

  const browserWindow = window as BrowserWindow;
  const AudioContextConstructor = window.AudioContext ?? browserWindow.webkitAudioContext;
  if (!AudioContextConstructor) return null;

  try {
    audioContext = new AudioContextConstructor();
    return audioContext;
  } catch (error) {
    console.warn("Could not create notification audio context.", error);
    return null;
  }
}

/**
 * Must be called directly from a trusted user gesture (tap, click, or key press).
 * The app calls this on the first interaction anywhere, including the sign-in screen.
 */
export async function unlockNotificationAudio(): Promise<boolean> {
  const context = getAudioContext();
  if (!context) return false;

  try {
    if (context.state !== "running") await context.resume();
    const ready = context.state === "running";
    if (ready && typeof window !== "undefined") {
      window.dispatchEvent(new Event("restaurant-notification-audio-ready"));
    }
    return ready;
  } catch (error) {
    console.warn("Browser did not allow notification audio to start.", error);
    return false;
  }
}

export function isNotificationAudioReady(): boolean {
  return audioContext?.state === "running";
}

export function playNotificationAlarm(volume = 1): boolean {
  const context = getAudioContext();
  if (!context || context.state !== "running") return false;

  // Two groups of three short tones produce a distinct alert without an audio file.
  const tones = [
    { offset: 0, frequency: 880 },
    { offset: 0.24, frequency: 660 },
    { offset: 0.48, frequency: 880 },
    { offset: 1.02, frequency: 880 },
    { offset: 1.26, frequency: 660 },
    { offset: 1.5, frequency: 880 },
  ];

  const startAt = context.currentTime + 0.03;
  const peak = Math.max(0.01, Math.min(1, volume));

  try {
    for (const tone of tones) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = startAt + tone.offset;
      const duration = 0.19;

      oscillator.type = "square";
      oscillator.frequency.setValueAtTime(tone.frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
      gain.gain.setValueAtTime(peak, start + duration * 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    }

    return true;
  } catch (error) {
    console.warn("Could not schedule the notification alarm.", error);
    return false;
  }
}
