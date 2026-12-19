/** My AIs: your own AI services with their API key. Their models answer in NEXUS AI next to the
 *  model on this computer. Keys stay in the keyring; the page only ever learns that one exists. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, KeyRound, Plus, Search, Trash2 } from 'lucide-react';
import { nexusRpc, openExternalUrl } from '../api/client';
import { ConfirmDialog } from '../components/GlassUI';
import { Group, Pick, Row } from '../components/Rows';

type Preset = { id: string; name: string; base_url: string; needs_key: boolean; keys_at: string };
type Service = { id: string; name: string; preset: string; base_url: string; has_key: boolean };
export type MyAiModel = { id: string; provider: string; provider_name: string; model: string };
type Listed = { id: string; owner: string };

export const MYAI_EVENT = 'nexus-myai-changed';
const changed = () => window.dispatchEvent(new Event(MYAI_EVENT));

/** The models you chose, kept fresh when they change in the settings. */
export function useMyAiModels(): MyAiModel[] {
  const [list, setList] = useState<MyAiModel[]>([]);
  useEffect(() => {
    const load = () => { nexusRpc<MyAiModel[]>('myai_chosen').then(setList).catch(() => setList([])); };
    load();
    window.addEventListener(MYAI_EVENT, load);
    return () => window.removeEventListener(MYAI_EVENT, load);
  }, []);
  return list;
}

export const MyAis: React.FC<{ fail: (e: unknown) => void }> = ({ fail }) => {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const chosen = useMyAiModels();
  const [preset, setPreset] = useState('');
  const [key, setKey] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<Service | null>(null);
  const [removing, setRemoving] = useState<Service | null>(null);

  const load = useCallback(() => { nexusRpc<Service[]>('myai_list').then(setServices).catch(fail); }, [fail]);
  useEffect(() => {
    nexusRpc<Preset[]>('myai_presets').then((p) => { setPresets(p); setPreset((x) => x || p[0]?.id || ''); }).catch(fail);
    load();
  }, [load, fail]);

  const p = presets.find((x) => x.id === preset);
  const custom = !!p && !p.base_url;
  const ready = !!p && (!p.needs_key || key.trim().length > 8) && (!custom || /^https?:\/\//.test(address.trim()));

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    try {
      const s = await nexusRpc<Service>('myai_save', { preset, key: key.trim(), base_url: custom ? address.trim() : undefined });
      setKey(''); setAddress('');
      load();
      setOpen(s);
    } catch (err) { fail(err); } finally { setSaving(false); }
  };

  const remove = async (s: Service) => {
    try {
      await nexusRpc('myai_choose', { models: chosen.filter((m) => m.provider !== s.id).map((m) => ({ provider: m.provider, model: m.model })) });
      await nexusRpc('myai_delete', { id: s.id });
      load(); changed();
    } catch (err) { fail(err); }
  };

  if (open) return <Models service={open} chosen={chosen} back={() => setOpen(null)} fail={fail} />;

  return (
    <>
      <Group title="Your services" testId="myai-services" note="Keys stay in the keyring of this computer and are never shown again. Choose models to see them in the model menu of NEXUS AI.">
        {services.length === 0 && <Row title="No service yet" note="Add one below: NVIDIA, OpenRouter, Groq and any OpenAI-compatible address." />}
        {services.map((s) => {
          const n = chosen.filter((m) => m.provider === s.id).length;
          return (
            <div key={s.id} className="rw-row rw-tap myai-row" data-testid="myai-service">
              <button type="button" className="myai-open" onClick={() => setOpen(s)} aria-label={`Models of ${s.name}`}>
                <span className="myai-badge" aria-hidden>{s.name.slice(0, 1)}</span>
                <span className="rw-text">
                  <strong>{s.name}</strong>
                  <small>{n ? `${n} model${n > 1 ? 's' : ''} in NEXUS AI` : 'Choose models'}{s.has_key ? ' · key saved' : ''}</small>
                </span>
              </button>
              <button type="button" className="nx-icon-btn" aria-label={`Remove ${s.name}`} title="Remove" data-testid="myai-remove" onClick={() => setRemoving(s)}><Trash2 size={16} /></button>
            </div>
          );
        })}
      </Group>

      <Group title="Add a service" testId="myai-add">
        <form className="myai-form" onSubmit={add}>
          <Pick testId="myai-preset" aria-label="Service" value={preset} onChange={(e) => setPreset(e.target.value)}>
            {presets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Pick>
          {custom && <input className="rw-input" data-testid="myai-address" aria-label="Address" placeholder="https://…/v1" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)} />}
          <label className="myai-key">
            <KeyRound size={15} aria-hidden />
            <input data-testid="myai-key" type="password" autoComplete="off" spellCheck={false} aria-label="API key" placeholder={p?.needs_key ? 'API key' : 'API key (optional)'} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <button type="submit" className="rw-btn myai-go" data-testid="myai-save" disabled={!ready || saving}><Plus size={15} />{saving ? 'Checking' : 'Add'}</button>
        </form>
        {p?.keys_at && <p className="myai-hint">Get a key at <button type="button" className="myai-link" onClick={() => void openExternalUrl(p.keys_at)}>{new URL(p.keys_at).host}</button></p>}
      </Group>

      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.name ?? ''}?`}
        message="Its key is deleted from the keyring and its models leave NEXUS AI."
        confirmLabel="Remove"
        confirmTestId="myai-remove-confirm"
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => { if (removing) void remove(removing); setRemoving(null); }}
      />
    </>
  );
};

const Models: React.FC<{ service: Service; chosen: MyAiModel[]; back: () => void; fail: (e: unknown) => void }> = ({ service, chosen, back, fail }) => {
  const [list, setList] = useState<Listed[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    nexusRpc<Listed[]>('myai_models', { id: service.id }).then(setList).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [service.id]);
  const mine = useMemo(() => new Set(chosen.filter((m) => m.provider === service.id).map((m) => m.model)), [chosen, service.id]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const all = (list ?? []).filter((m) => words.every((w) => m.id.toLowerCase().includes(w)));
    return [...all.filter((m) => mine.has(m.id)), ...all.filter((m) => !mine.has(m.id))].slice(0, 200);
  }, [list, q, mine]);

  const toggle = async (model: string) => {
    const rest = chosen.map((m) => ({ provider: m.provider, model: m.model }));
    const next = mine.has(model) ? rest.filter((m) => !(m.provider === service.id && m.model === model)) : [...rest, { provider: service.id, model }];
    try { await nexusRpc('myai_choose', { models: next }); changed(); } catch (e) { fail(e); }
  };

  return (
    <div className="myai-models" data-testid="myai-models">
      <header className="myai-head">
        <button type="button" className="myai-back" data-testid="myai-back" onClick={back}><ChevronLeft size={18} />My AIs</button>
        <strong>{service.name}</strong>
        <span>{mine.size ? `${mine.size} chosen` : ''}</span>
      </header>
      <label className="nx-field"><Search size={16} /><input data-testid="myai-search" autoFocus placeholder="Search models" aria-label="Search models" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="rw-box nexus-card-standard myai-list">
        {error && <Row title="The list did not arrive" note={error} />}
        {!error && list === null && <div className="myai-wait" aria-busy="true"><i /><i /><i /></div>}
        {!error && list !== null && shown.length === 0 && <Row title={q ? 'Nothing matches' : 'This service lists no models'} />}
        {shown.map((m) => {
          const on = mine.has(m.id);
          return (
            <button key={m.id} type="button" className="rw-row rw-tap myai-model" data-on={on || undefined} data-testid="myai-model" aria-pressed={on} onClick={() => void toggle(m.id)}>
              <span className="rw-text"><strong>{m.id.split('/').pop()}</strong>{m.owner && <small>{m.owner}</small>}</span>
              <span className="myai-tick" aria-hidden>{on && <Check size={14} strokeWidth={3} />}</span>
            </button>
          );
        })}
      </div>
      <p className="rw-note">Chosen models appear in the model menu at the top of NEXUS AI, under My AIs.</p>
    </div>
  );
};
