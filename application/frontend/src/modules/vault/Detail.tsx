import React, { useEffect, useState } from 'react';
import { ChevronLeft, CircleAlert, Copy, ExternalLink, Eye, EyeOff, Fingerprint, Hash, Pencil, Star, StickyNote, Trash2 } from 'lucide-react';
import type { VaultItem } from '../../types/nexus';
import { openExternalUrl } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { tint } from '../../components/Win';
import { linkOf, siteOf, strengthOf, type Health } from './model';
import { LANG } from '../../utils/lang';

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
  onBack: () => void;
  onCopy: (text: string, label: string) => void;
  onEdit: () => void;
  onFavorite: () => void;
  onDelete: () => void;
}> = ({ item, health, hidden, onBack, onCopy, onEdit, onFavorite, onDelete }) => {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [item.id]);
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
                <button type="button" className="nx-icon-btn" aria-label="Copy the password" title="Copy" onClick={() => onCopy(d.password, type === 'access_key' ? 'Key' : 'Password')} data-testid="vault-copy-pw-btn">
                  <Copy className="w-4 h-4" />
                </button>
              </span>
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

      {(health.weak.has(item.id) || others) && (
        <div className="md-notice">
          <CircleAlert className="w-4 h-4" />
          <span>
            {health.weak.has(item.id) && `This password is ${strength.label.toLowerCase()}. `}
            {others && (others.length === 1 ? `${others[0]} has the same one. ` : `${others.length} other entries have the same one. `)}
            Change it on the website, then here.
          </span>
          <GlassButton size="sm" onClick={onEdit}>
            New password
          </GlassButton>
        </div>
      )}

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
      <footer>Changed on {new Date(item.updated_at).toLocaleDateString(LANG, { day: 'numeric', month: 'long', year: 'numeric' })}</footer>
    </article>
  );
};
