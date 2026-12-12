type Session = { type: string };

/**
 * Web Audio otherwise defaults to an ambient session on iOS. Requests the music playback
 * category, so the app activates the selected output route. Returns the session's type before.
 */
export function requestPlaybackSession(): string | undefined {
  const session = (navigator as Navigator & { audioSession?: Session }).audioSession;
  if (!session) return undefined;
  try {
    const before = session.type;
    if (before !== 'playback') session.type = 'playback';
    return before;
  } catch {
    return undefined;  // browsers with partial Audio Session implementations can still use Web Audio
  }
}
