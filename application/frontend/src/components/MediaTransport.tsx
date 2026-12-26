/**
 * MediaTransport — custom video/audio playback controls wired to the
 * real HTMLMediaElement state (no simulated playback, no fake buffering).
 *
 * Cinematic scrubber: progress ends at the playhead center (NexusSlider
 * geometry), the underlay is the browser-reported buffered range, and seeks
 * commit on scrub release so dragging never floods the media element with
 * currentTime writes. Time text updates are rAF-coalesced off `timeupdate`.
 * Over a film the controls are glass and leave when nobody moves; for music
 * the cover is the page, a little smaller while it is paused.
 * Keyboard: play button (native Enter/Space), slider arrows/Home/End via
 * NexusSlider, J/K/L and ±5s shortcuts on the transport root.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Music, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX, Minus, Plus, Timer } from 'lucide-react';
import { keepInTime, laterNow, setLater } from '../utils/inTime';
import { liquidRef } from '../utils/liquid';
import { NexusSlider } from './NexusSlider';
import { Waveform } from './Waveform';

const knob = liquidRef({ edge: 18, bend: 58, blur: 2, always: true });
const pane = liquidRef({ edge: 18, bend: 54, blur: 3, always: true });

export type MediaTransportKind = 'video' | 'audio';

interface MediaTransportProps {
  src: string;
  kind: MediaTransportKind;
  testIdPrefix?: string;
  poster?: string;
  autoPlay?: boolean;
  onFailed?: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export const MediaTransport: React.FC<MediaTransportProps> = ({
  src,
  kind,
  testIdPrefix = 'transport',
  poster,
  autoPlay = false,
  onFailed,
}) => {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const scrubbingRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const rafPendingRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedFrac, setBufferedFrac] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [ended, setEnded] = useState(false);

  const refreshBuffered = useCallback(() => {
    const m = mediaRef.current;
    if (!m || !Number.isFinite(m.duration) || m.duration <= 0) {
      setBufferedFrac(0);
      return;
    }
    for (let i = 0; i < m.buffered.length; i += 1) {
      if (m.buffered.start(i) <= m.currentTime && m.currentTime <= m.buffered.end(i)) {
        setBufferedFrac(Math.min(1, m.buffered.end(i) / m.duration));
        return;
      }
    }
    setBufferedFrac(0);
  }, []);

  // rAF-coalesced time sync — one state update per frame at most.
  const scheduleTimeSync = useCallback(() => {
    if (rafPendingRef.current || scrubbingRef.current) return;
    rafPendingRef.current = true;
    window.requestAnimationFrame(() => {
      rafPendingRef.current = false;
      const m = mediaRef.current;
      if (!m) return;
      setCurrent(m.currentTime);
      refreshBuffered();
    });
  }, [refreshBuffered]);

  useEffect(() => {
    const m = mediaRef.current;
    if (!m) return undefined;
    const onPlay = () => { setPlaying(true); setEnded(false); };
    const onPause = () => setPlaying(false);
    const onEnded = () => { setPlaying(false); setEnded(true); };
    const onMeta = () => {
      if (Number.isFinite(m.duration)) setDuration(m.duration);
      scheduleTimeSync();
    };
    const onVolume = () => {
      setVolume(m.volume);
      setMuted(m.muted);
    };
    m.addEventListener('play', onPlay);
    m.addEventListener('pause', onPause);
    m.addEventListener('ended', onEnded);
    m.addEventListener('loadedmetadata', onMeta);
    m.addEventListener('durationchange', onMeta);
    m.addEventListener('timeupdate', scheduleTimeSync);
    m.addEventListener('seeked', scheduleTimeSync);
    m.addEventListener('progress', refreshBuffered);
    m.addEventListener('volumechange', onVolume);
    return () => {
      m.removeEventListener('play', onPlay);
      m.removeEventListener('pause', onPause);
      m.removeEventListener('ended', onEnded);
      m.removeEventListener('loadedmetadata', onMeta);
      m.removeEventListener('durationchange', onMeta);
      m.removeEventListener('timeupdate', scheduleTimeSync);
      m.removeEventListener('seeked', scheduleTimeSync);
      m.removeEventListener('progress', refreshBuffered);
      m.removeEventListener('volumechange', onVolume);
    };
  }, [refreshBuffered, scheduleTimeSync]);

  // The sound of some files stops at a hole in it, while the pictures go on; a jump brings it back. So when no more
  // sound is read although there is some to come, the player makes that jump itself, to where it already is.
  useEffect(() => {
    if (!playing) return undefined;
    let bytes = -1, at = 0, quiet = 0, tries = 0;
    const t = window.setInterval(() => {
      const m = mediaRef.current as (HTMLMediaElement & { webkitAudioDecodedByteCount?: number }) | null;
      const now = m?.webkitAudioDecodedByteCount;
      if (!m || now === undefined || m.paused || m.seeking || scrubbingRef.current) return;
      const moved = m.currentTime - at;
      at = m.currentTime;
      if (now !== bytes) {
        if (bytes > 0 && now > bytes) tries = quiet > 2 ? tries : 0;
        bytes = now;
        quiet = 0;
        return;
      }
      // Without any sound from the start there is nothing to bring back; near the end all of it has been read.
      if (now <= 0 || moved < 0.2 || m.duration - m.currentTime < 3) return;
      quiet += 1;
      if (quiet < 3 || tries >= 3) return;
      quiet = 0;
      tries += 1;
      m.currentTime += 0.02;
    }, 500);
    return () => window.clearInterval(t);
  }, [playing]);

  // The pictures and the sound together, and nothing else moving behind the film: every picture that the graphics card
  // spends on the page is one that the film gets late.
  const [later, putLater] = useState(laterNow), [tuning, setTuning] = useState(false), timing = useRef<ReturnType<typeof keepInTime> | null>(null);
  useEffect(() => {
    const m = mediaRef.current;
    if (!(m instanceof HTMLVideoElement)) return undefined;
    const t = (timing.current = keepInTime(m));
    return () => { timing.current = null; t.stop(); };
  }, []);
  useEffect(() => {
    if (!playing || kind !== 'video') return undefined;
    const root = document.documentElement;
    root.setAttribute('data-film', '');
    return () => root.removeAttribute('data-film');
  }, [playing, kind]);
  const wait = (ms: number) => { const v = Math.min(500, Math.max(0, ms)); putLater(v); setLater(v); timing.current?.later(v); };

  const togglePlay = useCallback(() => {
    const m = mediaRef.current;
    if (!m) return;
    if (m.paused) {
      if (m.ended) m.currentTime = 0;
      void m.play().catch(() => {
        /* autoplay rejection — user gesture already present, ignore */
      });
    } else {
      m.pause();
    }
  }, []);

  const seekTo = useCallback((v: number) => {
    const m = mediaRef.current;
    if (!m || !Number.isFinite(m.duration) || m.duration <= 0) return;
    m.currentTime = Math.min(m.duration - 0.05, Math.max(0, v));
    setCurrent(m.currentTime);
    refreshBuffered();
  }, [refreshBuffered]);

  const skip = useCallback(
    (delta: number) => {
      const m = mediaRef.current;
      if (!m) return;
      seekTo((Number.isFinite(m.currentTime) ? m.currentTime : 0) + delta);
    },
    [seekTo]
  );

  const onRootKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Space on a focused button presses that button: on "Mute" it used to
    // start the playback instead. A slider keeps its own arrow keys.
    const on = e.target as HTMLElement;
    if (e.key === ' ' && on.closest('button')) return;
    if (e.key.startsWith('Arrow') && on.closest('[role="slider"]')) return;
    if (e.key === ' ' || e.key === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowRight' || e.key === 'l') {
      e.preventDefault();
      skip(5);
    } else if (e.key === 'ArrowLeft' || e.key === 'j') {
      e.preventDefault();
      skip(-5);
    }
  };

  const scrubValue = scrubbingRef.current && pendingSeekRef.current !== null
    ? pendingSeekRef.current
    : current;

  // Over a film the controls go away while it plays and nobody moves.
  const [awake, setAwake] = useState(true);
  const sleep = useRef(0), film = useRef<HTMLDivElement>(null);
  const wake = useCallback(() => {
    setAwake(true);
    window.clearTimeout(sleep.current);
    // Never from under the hand: not while a slider is held, nor while the delay of the sound is being set.
    const rest = () => { if (film.current?.querySelector('[data-held], .nx-pl-later')) sleep.current = window.setTimeout(rest, 600); else setAwake(false); };
    sleep.current = window.setTimeout(rest, 2200);
  }, []);
  useEffect(() => {
    wake();
    return () => window.clearTimeout(sleep.current);
  }, [playing, wake]);

  const id = (x: string) => `${testIdPrefix}-${x}`;
  const [drawn, setDrawn] = useState(false);
  const over = kind === 'video';
  const buttons = (
    <div className="nx-pl-main">
      <button ref={over ? knob : undefined} type="button" onClick={() => skip(-5)} aria-label="Back 5 seconds" title="Back 5 seconds" data-testid={id('back-5')}>
        <RotateCcw />
      </button>
      <button ref={over ? knob : undefined} type="button" className="nx-pl-play" onClick={togglePlay} aria-label={playing ? 'Pause' : ended ? 'Play again' : 'Play'} data-testid={id('play')}>
        <Play data-shown={!playing} fill="currentColor" strokeWidth={1} />
        <Pause data-shown={playing} fill="currentColor" strokeWidth={0} />
      </button>
      <button ref={over ? knob : undefined} type="button" onClick={() => skip(5)} aria-label="Forward 5 seconds" title="Forward 5 seconds" data-testid={id('fwd-5')}>
        <RotateCw />
      </button>
    </div>
  );
  const line = (
    <NexusSlider
      variant="cinematic"
      size="sm"
      min={0}
      max={Math.max(duration, 0.001)}
      step={0.1}
      value={Math.min(scrubValue, Math.max(duration, 0.001))}
      onChange={(v) => {
        pendingSeekRef.current = v;
        setCurrent(v);
      }}
      onScrubStart={() => {
        scrubbingRef.current = true;
        pendingSeekRef.current = scrubValue;
      }}
      onScrubEnd={(v) => {
        scrubbingRef.current = false;
        pendingSeekRef.current = null;
        seekTo(v);
      }}
      buffered={bufferedFrac}
      ariaLabel="Playback position"
      formatValue={(v) => `${formatTime(v)} of ${formatTime(duration)}`}
      disabled={duration <= 0}
      testId={id('scrub')}
      className="flex-1"
    />
  );
  const sound = (
    <div className="nx-pl-sound">
      <button
        type="button"
        onClick={() => {
          const m = mediaRef.current;
          if (m) m.muted = !m.muted;
        }}
        aria-label={muted ? 'Unmute' : 'Mute'}
        data-testid={id('mute')}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
      <NexusSlider
        variant="cinematic"
        size="sm"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        onChange={(v) => {
          const m = mediaRef.current;
          if (!m) return;
          m.volume = v;
          if (v > 0 && m.muted) m.muted = false;
        }}
        ariaLabel="Playback volume"
        formatValue={(v) => `${Math.round(v * 100)}%`}
        testId={id('volume')}
        className="nx-pl-volume"
      />
    </div>
  );
  const times = (
    <span className="nx-pl-times" data-testid={id('time')}>
      <span>{formatTime(scrubValue)}</span>
      <span aria-hidden="true">-{formatTime(Math.max(0, duration - scrubValue))}</span>
    </span>
  );

  if (kind === 'video')
    return (
      <div
        ref={film}
        className="nx-player nx-player-film"
        data-awake={awake || !playing}
        onKeyDown={(e) => {
          wake();
          onRootKeyDown(e);
        }}
        onPointerMove={wake}
        onPointerDown={wake}
        onFocus={wake}
        data-testid={id('transport')}
      >
        <video
          ref={mediaRef as React.RefObject<HTMLVideoElement>}
          src={src}
          poster={poster}
          autoPlay={autoPlay}
          onError={onFailed}
          playsInline
          onClick={togglePlay}
          data-testid={id('video')}
        />
        {buttons}
        <div className="nx-pl-bar" ref={pane}>
          {line}
          <div className="nx-pl-row">
            {times}
            {tuning && (
              <span className="nx-pl-later" role="group" aria-label="Sound later">
                <button type="button" aria-label="Sound earlier" data-testid={id('later-less')} disabled={later <= 0} onClick={() => wait(later - 20)}><Minus /></button>
                <b data-testid={id('later')}>{later ? `Sound ${later} ms later` : 'In time'}</b>
                <button type="button" aria-label="Sound later" data-testid={id('later-more')} disabled={later >= 500} onClick={() => wait(later + 20)}><Plus /></button>
              </span>
            )}
            <button type="button" className="nx-pl-tune" aria-pressed={tuning} aria-label="Sound and picture together" title="Sound comes before the picture? Make it wait" data-testid={id('tune')} onClick={() => setTuning((x) => !x)}><Timer /></button>
            {sound}
          </div>
        </div>
      </div>
    );
  return (
    <div className="nx-player nx-player-music" data-playing={playing} onKeyDown={onRootKeyDown} data-testid={id('transport')}>
      <audio ref={mediaRef as React.RefObject<HTMLAudioElement>} src={src} autoPlay={autoPlay} onError={onFailed} data-testid={id('audio')} className="hidden" />
      {poster && <img className="nx-pl-air" src={poster} alt="" aria-hidden="true" />}
      <div className="nx-pl-cover">{poster ? <img src={poster} alt="" draggable={false} /> : <Music strokeWidth={1.3} />}</div>
      <div className="nx-pl-line" data-drawn={drawn || undefined}>
        <Waveform src={src} at={duration ? scrubValue / duration : 0} onReady={setDrawn} />
        {line}
        {times}
      </div>
      {buttons}
      {sound}
    </div>
  );
};
