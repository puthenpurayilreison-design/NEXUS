/** NEXUS LIVE: what a channel, a programme and a recording are (the engine's own words). */
export type Lang = 'en' | 'it';
export type ChannelState = 'untested' | 'reachable' | 'unavailable' | 'temporary_error' | 'unsupported';

export interface LiveChannel {
  id: string;
  playlist_id: string;
  name: string;
  tvg_id: string | null;
  tvg_name: string | null;
  logo_url: string | null;
  group: string | null;
  country: string | null;
  language: string | null;
  state: ChannelState;
  state_detail: string | null;
  last_checked_at: string | null;
  favorite: boolean;
  play_count: number;
  last_played_at: string | null;
  playlist_name: string;
}


export interface EpgNowEntry {
  start?: string;
  stop?: string;
  title?: string;
  description?: string;
}

export interface EpgNowRow {
  channel_id: string;
  channel_name: string;
  tvg_id: string;
  now: EpgNowEntry | null;
  next: EpgNowEntry | null;
}

/** A film made from a channel (engine: live_record.rs). */
export interface Recording {
  id: string;
  channel_id: string;
  channel: string;
  title: string | null;
  state: 'planned' | 'recording' | 'joining' | 'done' | 'failed' | 'cancelled' | 'missed';
  starts_at: string;
  ends_at: string | null;
  path: string | null;
  bytes: number;
  secs: number;
  note: string | null;
}
