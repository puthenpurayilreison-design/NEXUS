import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, CircleAlert, Copy, ExternalLink, Eye, EyeOff, Fingerprint, Hash, KeyRound, Pencil, Star, StickyNote, Trash2 } from 'lucide-react';
import type { VaultItem } from '../../types/nexus';
import { openExternalUrl } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { tint } from '../../components/Win';
import { day, whyOf } from './Checkup';
import { CodeFace, type Live } from './Codes';
import { linkOf, siteOf, strengthOf, type Health } from './model';

export const Avatar: React.FC<{ item: VaultItem; large?: boolean }> = ({ item, large }) => {
  const type = item.data.credential_type;
  const note = !item.data.password && !item.data.username && !item.data.email && item.data.notes;
  const size = large ? 'w-6 h-6' : 'w-[18px] h-[18px]';
  return (
    <span className="vt-avatar" data-large={large} data-tint={tint(item.data.title)} aria-hidden="true">
      {type === 'code_password' ? <Hash className={size} /> : type === 'access_key' ? <Fingerprint className={size} /> : note ? <StickyNote className={size} /> : ([...item.data.title.trim()][0] ?? '?').toUpperCase()}
    </span>
  );
};

/** Digits and signs in their own colour, so O and 0 cannot be mixed up. */
const Letters: React.FC<{ text: string }> = ({ text }) => (
  <>
    {[...text].map((c, i) => (
      <span key={i} data-c={/\d/.test(c) ? 'digit' : /[\p{L}]/u.test(c) ? undefined : 'sign'}>
        {c}
      </span>
    ))}
  </>
);

export const Detail: React.FC<{
  item: VaultItem;
  health: Health;
  hidden: boolean;
  code: Live | undefined;
  onBack: () => void;
  onCopy: (text: string, label: string) => void;
  onCopyPassword: () => void;
  onEdit: () => void;
  onFavorite: () => void;
  onDelete: () => void;
}> = ({ item, health, hidden, code, onBack, onCopy, onCopyPassword, onEdit, onFavorite, onDelete }) => {
  const [shown, setShown] = useState(false), [past, setPast] = useState(false);
  useEffect(() => { setShown(false); setPast(false); }, [item.id]);
  const d = item.data;
  const type = d.credential_type;
  const link = linkOf(d.url);
  const strength = strengthOf(d.password);
  const others = health.shared.get(item.id);
  const rows: { label: string; value: string; copy: string }[] = [
    { label: type === 'code_password' ? 'Code' : 'User name', value: d.username, copy: type === 'code_password' ? 'Code' : 'User name' },
    { label: 'Mail', value: d.email, copy: 'Mail address' },
  ].filter((r) => r.value);

  return (
    <article className="vt-detail" data-testid="vault-detail">
      <header>
        <button type="button" className="nx-icon-btn vt-back" onClick={onBack} aria-label="Back to the list">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <Avatar item={item} large />
        <div>
          <h3>{d.title}</h3>
          <p>
            {item.category}
            {item.folder !== 'General' && `, in ${item.folder}`}
          </p>
        </div>
        <button type="button" className="nx-icon-btn" aria-pressed={item.favorite} aria-label={item.favorite ? 'Not a favourite any more' : 'Make it a favourite'} title="Favourite" onClick={onFavorite}>
          <Star className={`w-[18px] h-[18px] ${item.favorite ? 'fill-[var(--tone-amber)] text-[var(--tone-amber)]' : ''}`} />
        </button>
        <GlassButton size="sm" onClick={onEdit} testId="vault-edit-btn">
          <Pencil className="w-4 h-4" /> Edit
        </GlassButton>
        <ActionMenu label={`More for ${d.title}`} actions={[{ id: 'delete', label: 'Delete', icon: Trash2, danger: true, run: onDelete }]} />
      </header>

      {(rows.length > 0 || d.password || d.url) && (
        <dl>
          {rows.map((r) => (
            <div key={r.label}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
              <button type="button" className="nx-icon-btn" aria-label={`Copy the ${r.copy.toLowerCase()}`} title="Copy" onClick={() => onCopy(r.value, r.copy)}>
                <Copy className="w-4 h-4" />
              </button>
            </div>
          ))}
          {d.password && (
            <div>
              <dt>{type === 'access_key' ? 'Key' : 'Password'}</dt>
              <dd className="vt-secret" data-shown={shown}>
                {shown ? <Letters text={d.password} /> : '••••••••••••'}
              </dd>
              <span>
                <button type="button" className="nx-icon-btn" aria-pressed={shown} aria-label={shown ? 'Hide' : 'Show'} title={shown ? 'Hide' : 'Show'} onClick={() => setShown(!shown)} data-testid="vault-reveal-btn">
                  {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
                <button type="button" className="nx-icon-btn" aria-label="Copy the password" title="Copy" onClick={onCopyPassword} data-testid="vault-copy-pw-btn">
                  <Copy className="w-4 h-4" />
                </button>
              </span>
            </div>
          )}
          {code && (
            <div>
              <dt>Code</dt>
              <dd className="vt-code"><CodeFace live={code} large /></dd>
              <button type="button" className="nx-icon-btn" aria-label="Copy the code" title="Copy (K)" onClick={() => onCopy(code.code, 'Code')} data-testid="vault-copy-code"><Copy className="w-4 h-4" /></button>
            </div>
          )}
          {d.url && (
            <div>
              <dt>Website</dt>
              <dd>{siteOf(d.url)}</dd>
              <span>
                {link && (
                  <button type="button" className="nx-icon-btn" aria-label="Open the website" title="Open" onClick={() => openExternalUrl(link)}>
                    <ExternalLink className="w-4 h-4" />
                  </button>
                )}
                <button type="button" className="nx-icon-btn" aria-label="Copy the address" title="Copy" onClick={() => onCopy(d.url, 'Address')}>
                  <Copy className="w-4 h-4" />
                </button>
              </span>
            </div>
          )}
        </dl>
      )}

      {(health.weak.has(item.id) || others || health.leaked.has(item.id)) && (
        <div className="md-notice">
          <CircleAlert className="w-4 h-4" />
          <span>
            {health.leaked.has(item.id) && `${whyOf(item, health, 'leaked')}: anybody can try it. `}
            {health.weak.has(item.id) && `This password is ${strength.label.toLowerCase()}. `}
            {others && (others.length === 1 ? `${others[0]} has the same one. ` : `${others.length} other entries have the same one. `)}
            Change it on the website, then here.
          </span>
          <GlassButton size="sm" onClick={onEdit}>
            New password
          </GlassButton>
        </div>
      )}
      {health.bare.has(item.id) && <button type="button" className="vt-link vt-hint" onClick={onEdit}><KeyRound className="w-4 h-4" /> {siteOf(d.url)} can ask for a code, too. Add its 2FA key</button>}

      {d.notes && (
        <section>
          <h4>Notes</h4>
          {hidden && !shown ? (
            <button type="button" className="vt-veil" onClick={() => setShown(true)}>
              <Eye className="w-4 h-4" /> Show the notes
            </button>
          ) : (
            <p className="vt-notes">{d.notes}</p>
          )}
        </section>
      )}
      {item.tags.length > 0 && (
        <ul className="vt-tags" aria-label="Tags">
          {item.tags.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      {(d.before?.length ?? 0) > 0 && (
        <section className="vt-past">
          <button type="button" aria-expanded={past} onClick={() => setPast(!past)} data-testid="vault-past"><ChevronDown className="w-4 h-4" /> Passwords before this one <em>{d.before!.length}</em></button>
          {past && <ul>{d.before!.map((b) => <li key={`${b.until}${b.password}`}><span><b className="vt-secret" data-shown="true"><Letters text={b.password} /></b><small>until {day(b.until)}</small></span><button type="button" className="nx-icon-btn" aria-label={`Copy the password used until ${day(b.until)}`} title="Copy" onClick={() => onCopy(b.password, 'Old password')}><Copy className="w-4 h-4" /></button></li>)}</ul>}
        </section>
      )}
      <footer>{d.password && d.password_at ? `Password from ${day(d.password_at)}` : `Changed on ${day(item.updated_at)}`}</footer>
    </article>
  );
};
