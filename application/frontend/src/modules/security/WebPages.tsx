/** Extract › Web page: what a public page says about itself. One address, one visit: nothing is followed, and before the
 *  page the site is asked whether programs are welcome (robots.txt). What comes back is shown as text, never run. */
import React, { useEffect, useState } from 'react';
import { ArrowDownRight, Check, CircleAlert, Cookie, Copy, FileJson2, FileText, FolderOutput, Globe, Image as Pictures, Info, Link2, Radar, Search, ShieldCheck, Square, Table2, X } from 'lucide-react';
import { formatBytes, copyTextToClipboard, nexusRpc, openExternalUrl, revealOutputFile } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import type { Notify } from '../files/JobList';
import { Progress } from './Files';
import { isBusy, table, type Table, type Visit } from './table';
import { clock, many, stageOf, words } from './words';

interface WebLink { url: string; text: string; own: boolean }
interface Seen {
  asked: string; url: string; hops: { url: string; status: number }[]; robots: { url: string; state: 'there' | 'none' | 'unreachable'; allowed: boolean; rule: string | null; delay: number | null; sitemaps: string[] };
  status: number; at: string; ms: number; bytes: number; kind: string; stopped: string | null; headers: { name: string; value: string; meaning: string | null }[]; safety: { name: string; ok: boolean; text: string }[]; cookies: { name: string; secure: boolean; http_only: boolean; lasts: string }[];
  title: string | null; description: string | null; canonical: string | null; language: string | null; author: string | null; generator: string | null; robots_meta: string | null; graph: [string, string][]; feeds: WebLink[]; outline: [number, string][]; links: WebLink[]; pictures: { url: string; alt: string }[];
  data: [string, unknown][]; outside: { host: string; kinds: string[]; count: number; who: string | null; what: string | null }[]; text: string; words: number; left_out: number;
}
const WHAT: Record<string, string> = { tracking: 'follows visitors', ads: 'advertising', consent: 'asks for consent', content: 'content', payment: 'payments', errors: 'watches for errors' };
type Tab = 'about' | 'text' | 'links' | 'pictures' | 'others' | 'headers';

const Report: React.FC<{ id: string; notify: Notify }> = ({ id, notify }) => {
  const [s, setS] = useState<Seen | null>(null), [tab, setTab] = useState<Tab>('about'), [q, setQ] = useState('');
  useEffect(() => {
    let on = true;
    setS(null);
    setTab('about');
    nexusRpc<Seen>('inspect_page', { id }).then((r) => on && setS(r)).catch(() => undefined);
    return () => {
      on = false;
    };
  }, [id]);
  if (!s) return null;
  const copy = (t: string, what: string) => void copyTextToClipboard(t).then((ok) => notify(ok ? `${what} copied` : 'It could not be copied', ok ? 'success' : 'error'));
  const save = async (format: string) => {
    try {
      const r = await nexusRpc<{ path: string; name: string }>('inspect_keep_page', { id, format });
      notify(`Saved as ${r.name}`, 'success', { kind: 'done', title: r.name, open: () => void revealOutputFile(r.path) });
    } catch (e) {
      notify(words(e, 'It could not be saved.'), 'error');
    }
  };
  const has = (t: string) => !q || t.toLowerCase().includes(q.toLowerCase()), follow = s.outside.filter((o) => o.what === 'tracking' || o.what === 'ads').length;
  const about: [string, React.ReactNode][] = [
    ['Title', s.title], ['Description', s.description], ['Main address', s.canonical], ['Language', s.language], ['Author', s.author], ['Made with', s.generator], ['For search engines', s.robots_meta],
    ['Data for programs', s.data.length ? [...new Set(s.data.map((d) => d[0]))].join(', ') : null], ['Feeds', s.feeds.length ? s.feeds.map((f) => f.url).join(', ') : null],
  ];
  return (
    <>
      <section className="nx-card wp-head" data-testid="wp-head" data-stopped={s.stopped ? true : undefined}>
        <i aria-hidden="true"><Globe size={24} /></i>
        <div>
          <h3>{s.title ?? s.url.split('/')[2]}</h3>
          <p><button type="button" title="Open in the browser" onClick={() => openExternalUrl(s.url)}>{s.url}</button></p>
          <small>Answered {s.status || 'nothing'} in {(s.ms / 1000).toFixed(1)} s, {formatBytes(s.bytes)}, {clock(s.at.replace('Z', '')).time} UTC</small>
        </div>
        <span className="xt-save"><ActionMenu label="Save what the page says" testId="wp-save" icon={<><FolderOutput size={16} /><span>Save</span></>} actions={[{ id: 'md', label: 'Everything, as Markdown', icon: FileText, run: () => void save('md') }, { id: 'txt', label: 'Only the text', icon: FileText, run: () => void save('txt') }, { id: 'csv', label: 'Links and pictures, as CSV', icon: Table2, run: () => void save('csv') }, { id: 'json', label: 'Everything, for a program (JSON)', icon: FileJson2, apart: true, run: () => void save('json') }]} /></span>
      </section>
      {s.stopped && <p className="sw-wrong" role="alert"><CircleAlert size={16} />{s.stopped}</p>}
      <section className="nx-card wp-way" data-testid="wp-way">
        <ol>
          <li data-ok={s.robots.allowed}><b>{s.robots.state === 'there' ? 'The rules of the site were read' : s.robots.state === 'none' ? 'The site has no rules for programs' : 'The site did not say its rules'}</b><small>{s.robots.rule ? `“${s.robots.rule}”` : s.robots.state === 'there' ? 'This page is open to programs' : ''}{s.robots.delay ? `, ${s.robots.delay} s between two visits` : ''}</small></li>
          {s.hops.map((h, i) => <li key={`${h.url}${i}`} data-ok={h.status < 400}><b>{h.status}{i < s.hops.length - 1 ? <ArrowDownRight size={14} aria-label="sends to" /> : null}</b><small>{h.url}</small></li>)}
        </ol>
      </section>
      {!s.stopped && (
        <section className="nx-card xt" data-testid="wp">
          <header>
            <SegmentedGlassBar<Tab> layoutId="sx-page" size="sm" ariaLabel="What the page says" value={tab} onChange={setTab} options={[{ id: 'about', label: 'About' }, { id: 'text', label: 'Text', disabled: !s.text }, { id: 'links', label: 'Links', disabled: !s.links.length }, { id: 'pictures', label: 'Pictures', disabled: !s.pictures.length }, { id: 'others', label: 'Others', disabled: !s.outside.length && !s.cookies.length }, { id: 'headers', label: 'Answer', testId: 'wp-headers' }].map((o) => ({ testId: `wp-${o.id}`, ...o })) as { id: Tab; label: string }[]} />
            {(tab === 'links' || tab === 'pictures') && <label className="se-find"><Search size={15} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an address" aria-label="Find an address" spellCheck={false} /></label>}
          </header>
          {tab === 'about' && (
            <>
              <dl className="sk-lines wp-about">{about.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ? <span>{v}</span> : <span className="sa-no">Not available</span>}</dd></div>)}</dl>
              {s.graph.length > 0 && <><h4 className="wp-sub">How it looks when it is shared (Open Graph)</h4><dl className="sk-lines">{s.graph.map(([k, v], i) => <div key={`${k}${i}`}><dt>{k}</dt><dd><span>{v}</span></dd></div>)}</dl></>}
              <h4 className="wp-sub">How safe the site keeps its visitors</h4>
              <ul className="wp-safe">{s.safety.map((x) => <li key={x.name} data-ok={x.ok}>{x.ok ? <ShieldCheck size={16} /> : <CircleAlert size={16} />}<span><b>{x.name}</b>{x.ok || x.name === 'Safe connection' ? x.text : `Not said. ${x.text}`}</span></li>)}</ul>
              {s.data.map(([k, v], i) => <details key={i} className="wp-data"><summary>{k}<small>JSON-LD</small></summary><pre>{JSON.stringify(v, null, 2)}</pre></details>)}
            </>
          )}
          {tab === 'text' && <article className="sx-words"><h4>{many(s.words, 'word')}<button type="button" className="nx-icon-btn" aria-label="Copy the text" title="Copy the text" onClick={() => copy(s.text, 'Text')}><Copy size={14} /></button></h4><div>{s.text.split('\n').map((l, i) => <span key={i}>{l || '\u00a0'}</span>)}</div></article>}
          {tab === 'links' && <ul className="xt-list">{s.links.filter((l) => has(l.url + l.text)).slice(0, 600).map((l, i) => <li key={`${l.url}${i}`} data-own={l.own}><Link2 size={15} /><span><b>{l.text || l.url}</b><small>{l.url}{l.own ? '' : ' · another site'}</small></span><button type="button" className="nx-icon-btn" aria-label="Copy the link" title="Copy the link" onClick={() => copy(l.url, 'Link')}><Copy size={14} /></button></li>)}</ul>}
          {tab === 'pictures' && <><p className="se-none"><Info size={14} /> The addresses of the pictures. NEXUS did not ask for the pictures themselves.</p><ul className="xt-list">{s.pictures.filter((p) => has(p.url + p.alt)).map((p, i) => <li key={`${p.url}${i}`}><Pictures size={15} /><span><b>{p.alt || 'No description'}</b><small>{p.url}</small></span><button type="button" className="nx-icon-btn" aria-label="Copy the address" title="Copy the address" onClick={() => copy(p.url, 'Address')}><Copy size={14} /></button></li>)}</ul></>}
          {tab === 'others' && (
            <>
              <p className="wp-count">{s.outside.length ? `Whoever opens this page also calls ${many(s.outside.length, 'other site')}${follow ? `: ${follow} of them ${follow === 1 ? 'follows' : 'follow'} visitors or ${follow === 1 ? 'shows' : 'show'} advertising` : ''}.` : 'This page calls no other site.'}</p>
              <ul className="xt-list">{s.outside.map((o) => <li key={o.host} data-what={o.what ?? undefined}><Radar size={15} /><span><b>{o.who ?? o.host}</b><small>{o.who ? `${o.host} · ` : ''}{o.kinds.join(', ')}, {o.count}×</small></span>{o.what && <em>{WHAT[o.what] ?? o.what}</em>}</li>)}</ul>
              {s.cookies.length > 0 && <><h4 className="wp-sub">Cookies it gives with the first answer</h4><ul className="xt-list">{s.cookies.map((c) => <li key={c.name}><Cookie size={15} /><span><b>{c.name}</b><small>{c.lasts}{c.secure ? ', only on a locked connection' : ''}{c.http_only ? ', hidden from scripts' : ''}</small></span></li>)}</ul></>}
            </>
          )}
          {tab === 'headers' && <ul className="se-group wp-answer">{s.headers.map((h, i) => <li key={`${h.name}${i}`}><button type="button" title="Copy" onClick={() => copy(`${h.name}: ${h.value}`, h.name)}><span><b>{h.meaning ?? h.name}</b><code>{h.name}</code></span><span className="se-value">{h.value}</span><i /></button></li>)}</ul>}
        </section>
      )}
      {s.left_out > 0 && <p className="xc-honest">{many(s.left_out, 'address or number of a person', 'addresses and numbers of people')} on this page {s.left_out === 1 ? 'was' : 'were'} left out on purpose.</p>}
    </>
  );
};

export const WebPages: React.FC<{ t: Table; notify: Notify; first?: string }> = ({ t, notify, first = '' }) => {
  const [urls, setUrls] = useState(first), [open, setOpen] = useState<string | null>(null), [asking, setAsking] = useState(false);
  const shown = t.visits.find((v) => v.id === open) ?? t.visits[0] ?? null, list = urls.split(/\s+/).filter(Boolean);
  const go = async () => {
    if (!list.length || asking) return;
    setAsking(true);
    try {
      const r = await table.run<{ ids: string[] }>('inspect_visit', { urls });
      setOpen(r.ids[0]);
      setUrls((now) => (now === urls ? '' : now)); // the next address may be there already
    } catch (e) {
      notify(words(e, 'The page could not be asked for.'), 'error');
    } finally {
      setAsking(false);
    }
  };
  const row = (v: Visit) => (
    <li key={v.id} data-on={v.id === shown?.id || undefined}>
      <button type="button" aria-current={v.id === shown?.id || undefined} onClick={() => setOpen(v.id)}>
        {isBusy(v.job) ? <Progress job={v.job} size={18} /> : v.job.state === 'done' && !v.stopped ? <Check size={16} className="xc-tick" /> : <CircleAlert size={16} className="sf-bad" />}
        <b>{v.title ?? v.asked}</b><small>{isBusy(v.job) ? stageOf(v.job) : v.job.error ?? v.stopped ?? v.url}</small>
      </button>
      <button type="button" className="nx-icon-btn" aria-label={`Forget ${v.asked}`} title="Forget it" onClick={() => void table.run('inspect_forget', { ids: [v.id] })}><X size={14} /></button>
    </li>
  );
  return (
    <div className="sw" data-testid="sx-web">
      <section className="nx-card wp-ask">
        <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <label><Globe size={18} /><textarea rows={Math.min(5, Math.max(1, urls.split('\n').length))} value={urls} data-testid="wp-urls" spellCheck={false} aria-label="Addresses of public pages, one for each line" placeholder="https://example.org/page" onChange={(e) => setUrls(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void go(); } }} /></label>
          <GlassButton type="submit" variant="primary" testId="wp-go" disabled={!list.length || asking}><Search size={16} /> {list.length > 1 ? `Look at ${list.length} pages` : 'Look at the page'}</GlassButton>
        </form>
        <p><Info size={14} />NEXUS asks the site for its rules and then for this page, once. It signs in nowhere, opens no closed doors, and leaves out addresses and numbers of people.</p>
      </section>
      {t.visits.length > 1 && <section className="nx-card xc-many wp-list"><ul>{t.visits.map(row)}</ul></section>}
      {shown && isBusy(shown.job) && <section className="nx-card xc-working" aria-live="polite"><Progress job={shown.job} size={54} /><p><strong>{stageOf(shown.job)}</strong><span>{shown.asked}</span></p><GlassButton size="sm" variant="ghost" onClick={() => void table.stop([shown.id])}><Square size={13} /> Stop</GlassButton></section>}
      {shown && (shown.job.state === 'failed' || shown.job.state === 'stopped') && <p className="sw-wrong" role="alert" data-testid="wp-wrong"><CircleAlert size={16} />{shown.job.error ?? 'Stopped.'}</p>}
      {shown && shown.job.state === 'done' && <Report id={shown.id} notify={notify} />}
    </div>
  );
};
