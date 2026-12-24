/** NX COUNT: finds a film on TMDB. The key belongs to the user and stays in the engine; without one, the film is written by hand. */
import { Busy } from '../../components/sea';
import React, { useEffect, useRef, useState } from 'react';
import { Clapperboard, Search } from 'lucide-react';
import { nexusRpc, openExternalUrl } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import type { Film } from './model';
import { LANG } from '../../utils/lang';

interface Found {
  id: number;
  title: string;
  original: string | null;
  year: string | null;
  release_date: string | null;
  small: string | null;
}
export type Picked = Film & { release_date: string | null };

export const TMDB_NOTICE = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';

export const FilmPicker: React.FC<{ hasKey: boolean; onKey: () => void; onPick: (f: Picked) => void; notify: Notify }> = ({ hasKey, onKey, onPick, notify }) => {
  const [find, setFind] = useState('');
  const [list, setList] = useState<Found[] | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [taking, setTaking] = useState<number | null>(null);
  const turn = useRef(0);
  const language = navigator.language || 'en-US';
  // Before a title is written: what comes to the cinema next. It is a gift, so without an answer it is just not there.
  const [soon, setSoon] = useState<Found[]>([]);
  useEffect(() => {
    if (hasKey) nexusRpc<{ films: Found[] }>('count_movies_coming', { language }).then((r) => setSoon(r.films), () => undefined);
  }, [hasKey, language]);

  const search = async (words: string) => {
    const mine = (turn.current += 1);
    setBusy(true);
    setWrong(null);
    try {
      const r = await nexusRpc<{ films: Found[] }>('count_movie_search', { query: words, language });
      // An older answer that comes late does not replace a newer one.
      if (mine === turn.current) setList(r.films);
    } catch (e: unknown) {
      if (mine === turn.current) {
        setWrong(said(e, 'TMDB does not answer.'));
        setList(null);
      }
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };
  useEffect(() => {
    const words = find.trim();
    if (!hasKey || words.length < 2) {
      turn.current += 1;
      setList(null);
      setBusy(false);
      setWrong(null);
      return undefined;
    }
    const t = window.setTimeout(() => void search(words), 480);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find, hasKey]);

  const take = async (f: Found) => {
    setTaking(f.id);
    try {
      const full = await nexusRpc<Picked & { poster_path: string | null }>('count_movie', { id: f.id, language });
      onPick(full);
      setFind('');
      if (full.poster_path && !full.poster) notify('The film is here, its poster could not be fetched.', 'info');
    } catch (e: unknown) {
      setWrong(said(e, 'This film could not be read.'));
    } finally {
      setTaking(null);
    }
  };

  if (!hasKey) {
    return (
      <button type="button" className="nc-find-none" onClick={onKey} data-testid="count-tmdb-setup">
        <Clapperboard className="w-5 h-5" />
        <span><strong>Find films with their poster</strong><small>Needs your own free TMDB key. Or write the film below by hand.</small></span>
      </button>
    );
  }
  return (
    <div className="nc-find">
      <label className="nx-field">
        {busy ? <Busy size={16} /> : <Search className="w-4 h-4" />}
        <input
          type="text"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            // Enter looks at once, and does not send the whole form.
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (find.trim()) void search(find.trim());
          }}
          placeholder="Search a film on TMDB"
          aria-label="Search a film"
          data-testid="count-film-search"
          autoComplete="off"
        />
      </label>
      {!find.trim() && soon.length > 0 && (
        <div className="nc-soon" data-testid="count-films-coming">
          <h4>Coming to the cinema</h4>
          <ul>
            {soon.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => void take(f)} disabled={taking !== null} title={f.title}>
                  <span>{taking === f.id ? <Busy size={20} /> : <><Clapperboard className="w-5 h-5" />{f.small && <img src={`./api/live/logo?url=${encodeURIComponent(f.small)}`} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} />}</>}</span>
                  <strong>{f.title}</strong>
                  <small>{f.release_date && new Date(`${f.release_date}T12:00`).toLocaleDateString(LANG, { day: 'numeric', month: 'short', year: f.release_date.startsWith(String(new Date().getFullYear())) ? undefined : 'numeric' })}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {wrong && <p className="nc-find-wrong" role="status">{wrong}</p>}
      {list && list.length === 0 && <p className="nc-find-wrong">No film with this title. Write it by hand below.</p>}
      {list && list.length > 0 && (
        <ul data-testid="count-film-results">
          {list.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => void take(f)} disabled={taking !== null}>
                <span className="nc-find-art">{taking === f.id ? <Busy size={16} /> : f.small ? <img src={`./api/live/logo?url=${encodeURIComponent(f.small)}`} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} /> : <Clapperboard className="w-4 h-4" />}</span>
                <span><strong>{f.title}</strong><small>{[f.year ?? 'No date yet', f.original].filter(Boolean).join(' · ')}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const TmdbSheet: React.FC<{ open: boolean; hasKey: boolean; notify: Notify; onClose: () => void; onChanged: () => void }> = ({ open, hasKey, notify, onClose, onChanged }) => {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setKey('');
    setWrong(null);
  }, [open]);
  const send = async (value: string) => {
    setBusy(true);
    setWrong(null);
    try {
      await nexusRpc('count_movie_key', { key: value });
      setKey('');
      onChanged();
      notify(value ? 'TMDB accepts the key. You can search films now.' : 'The key is gone from this computer.', 'success');
      onClose();
    } catch (e: unknown) {
      setWrong(said(e, 'The key could not be checked.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <GlassModal open={open} title="Films from TMDB" onClose={onClose} maxWidth="max-w-md" testId="count-tmdb">
      <form
        className="vt-sheet pd-side"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void send(key.trim());
        }}
      >
        <p className="vt-found">{hasKey ? 'A key is saved in the keyring of this computer. You can put another one in its place.' : 'TMDB gives a free key for personal use. Make an account, open Settings › API, and copy the key here.'}</p>
        <div className="pd-field">
          <span>TMDB key<button type="button" className="vt-link" onClick={() => openExternalUrl('https://www.themoviedb.org/settings/api')}>Open TMDB</button></span>
          <input type="password" aria-label="TMDB key" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={Boolean(wrong)} data-testid="count-tmdb-key" />
          <small>It stays in the keyring and is sent only to TMDB.</small>
        </div>
        {wrong && <p className="vt-wrong" role="alert">{wrong}</p>}
        <p className="nc-notice">{TMDB_NOTICE}</p>
        <footer>
          {hasKey && <GlassButton variant="ghost" onClick={() => void send('')} disabled={busy}>Remove the key</GlassButton>}
          <GlassButton type="submit" variant="primary" loading={busy} disabled={!key.trim()}>Save</GlassButton>
        </footer>
      </form>
    </GlassModal>
  );
};
