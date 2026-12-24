/** NEXUS LIVE: why a channel does not play, in words, and whether it is worth trying again. */
import type { Lang } from './types';

export type PlayerErrorKind =
  | 'manifest-load'
  | 'manifest-parse'
  | 'level-load'
  | 'frag-load'
  | 'network'
  | 'media'
  | 'unsupported'
  | 'auth'
  | 'expired'
  | 'unknown';

export interface PlayerFailure {
  kind: PlayerErrorKind;
  transient: boolean;
  code?: number;
  /** Technical hls.js detail shown alongside the human message. */
  detail?: string;
}

const FAILURE_TEXT: Record<PlayerErrorKind, { en: string; it: string }> = {
  'manifest-load': {
    en: 'Could not load the stream playlist (network error or provider blocking).',
    it: 'Impossibile caricare la playlist del canale (errore di rete o blocco del provider).',
  },
  'manifest-parse': {
    en: 'The server responded, but the playlist is not a valid HLS manifest.',
    it: 'Il server ha risposto, ma la playlist non è un manifest HLS valido.',
  },
  'level-load': {
    en: 'A variant playlist could not be reloaded.',
    it: 'Ricaricamento di una playlist variante non riuscito.',
  },
  'frag-load': {
    en: 'A media segment could not be loaded.',
    it: 'Caricamento di un segmento multimediale non riuscito.',
  },
  network: {
    en: 'The provider is temporarily unreachable — try again shortly.',
    it: 'Il provider è momentaneamente irraggiungibile — riprova tra poco.',
  },
  media: {
    en: 'The media could not be decoded (unsupported codec or corrupted stream).',
    it: 'Flusso non decodificabile (codec non supportato o stream corrotto).',
  },
  unsupported: {
    en: 'This stream format or container is not supported by the in-app engine.',
    it: 'Questo formato o contenitore non è supportato dal player interno.',
  },
  auth: {
    en: 'The stream server rejected access — credentials may be wrong or expired.',
    it: 'Il server ha negato l’accesso — credenziali errate o scadute.',
  },
  expired: {
    en: 'The stream URL no longer exists (the channel may have moved).',
    it: 'L’URL del canale non esiste più (il canale potrebbe essere stato spostato).',
  },
  unknown: {
    en: 'Playback failed.',
    it: 'Riproduzione non riuscita.',
  },
};

export function describeFailure(failure: PlayerFailure, lang: Lang): string {
  const pack = FAILURE_TEXT[failure.kind] ?? FAILURE_TEXT.unknown;
  const base = lang.startsWith('it') ? pack.it : pack.en;
  let out = failure.code ? `${base} (HTTP ${failure.code})` : base;
  if (failure.detail && failure.detail !== 'unknown') {
    out += ` [${failure.detail}]`;
  }
  return out;
}

/** hls.js fatal error details → honest class + recovery policy. */
export function classifyHlsError(details: string, responseCode?: number): PlayerFailure {
  const code = responseCode ?? 0;
  switch (details) {
    case 'manifestParsingError':
      return { kind: 'manifest-parse', transient: false };
    case 'manifestLoadTimeOut':
      return { kind: 'network', transient: true };
    case 'manifestLoadError':
      if (code === 401 || code === 403) return { kind: 'auth', transient: false, code };
      if (code === 404 || code === 410) return { kind: 'expired', transient: false, code };
      return { kind: 'manifest-load', transient: true, code: code || undefined };
    case 'levelLoadError':
    case 'levelLoadTimeOut':
      return { kind: 'level-load', transient: true };
    case 'fragLoadError':
    case 'fragLoadTimeOut':
    case 'fragParsingError':
      return { kind: 'frag-load', transient: true };
    case 'keyLoadError':
      return { kind: 'unsupported', transient: false };
    case 'manifestIncompatibleCodecsError':
    case 'bufferAddCodecError':
    case 'bufferIncompatibleCodecsError':
      // MSE rejected the codecs (e.g. proprietary-codec-less browser builds):
      // a real capability limit of the environment, not a network problem.
      return { kind: 'unsupported', transient: false };
    case 'bufferStalledError':
    case 'bufferNudgeOnStall':
      return { kind: 'media', transient: true };
    case 'mediaError':
      return { kind: 'media', transient: false };
    default:
      return { kind: 'unknown', transient: false };
  }
}

/** Proxy probe HTTP status → honest class. */
export function classifyHttpFailure(code: number): PlayerFailure {
  if (code === 401 || code === 403) return { kind: 'auth', transient: false, code };
  if (code === 404 || code === 410) return { kind: 'expired', transient: false, code };
  return { kind: 'network', transient: true, code };
}
