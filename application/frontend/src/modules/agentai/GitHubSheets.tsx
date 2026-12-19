/** Agent AI › Agent and GitHub.
 *  - Send: what the agent built goes to one of your repositories as a pull request. You see
 *    the repository, the branch and every file first; nothing leaves before you press the button.
 *  - Open: an HTML file of a repository comes into the Agent, to change it and send it back. */
import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, FileCode, GitPullRequest, Github } from 'lucide-react';
import { nexusRpc, openExternalUrl } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { Pick, Row } from '../../components/Rows';
import { say } from './shared';

export interface Source {
  repo: string;
  path: string;
  branch: string;
}
interface Repo {
  full_name: string;
  default_branch: string;
  private: boolean;
  can_push: boolean | null;
}
const LAST = 'nexus.agentai.repo';

export const slug = (s: string) => {
  const out = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return out || 'creation';
};

/** Connected? and the repositories you can write to; one place for both sheets. */
function useRepos(open: boolean, writable: boolean) {
  const [state, setState] = useState<{ connected: boolean | null; repos: Repo[]; error: string }>({ connected: null, repos: [], error: '' });
  useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      try {
        const s = await nexusRpc<{ connected: boolean }>('github_status');
        if (!s.connected) {
          if (alive) setState({ connected: false, repos: [], error: '' });
          return;
        }
        const list = await nexusRpc<Repo[]>('github_repos');
        if (alive) setState({ connected: true, repos: writable ? list.filter((r) => r.can_push !== false) : list, error: '' });
      } catch (e) {
        if (alive) setState({ connected: null, repos: [], error: say(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, writable]);
  return state;
}

function lastRepo() {
  try {
    return localStorage.getItem(LAST) || '';
  } catch {
    return '';
  }
}
function rememberRepo(r: string) {
  try {
    localStorage.setItem(LAST, r);
  } catch {
    /* this visit only */
  }
}

function NotConnected({ goGithub }: { goGithub: () => void }) {
  return (
    <Row title="Connect GitHub first" note="In Agent AI › GitHub, with a token that can write to your repositories.">
      <button type="button" className="rw-btn" onClick={goGithub}>
        Open GitHub
      </button>
    </Row>
  );
}

export function SendToGitHub({
  open,
  onClose,
  goGithub,
  creation,
}: {
  open: boolean;
  onClose: () => void;
  goGithub: () => void;
  creation: { title: string; html: string; kind: string; prompt: string; source?: Source };
}) {
  const { connected, repos, error: loadError } = useRepos(open, true);
  const [repo, setRepo] = useState('');
  const [branches, setBranches] = useState<string[]>([]);
  const [base, setBase] = useState('');
  const [path, setPath] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ url: string; files: string[]; base: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDone(null);
    setError('');
    setPath(creation.source?.path ?? `agent-ai/${slug(creation.title)}/index.html`);
  }, [open, creation.source?.path, creation.title]);
  useEffect(() => {
    if (!repos.length) return;
    const want = creation.source?.repo || lastRepo();
    setRepo((r) => (r && repos.some((x) => x.full_name === r) ? r : repos.find((x) => x.full_name === want)?.full_name ?? repos[0].full_name));
  }, [repos, creation.source?.repo]);
  useEffect(() => {
    if (!repo) return;
    let alive = true;
    const def = repos.find((r) => r.full_name === repo)?.default_branch || 'main';
    setBranches([def]);
    setBase(creation.source?.repo === repo ? creation.source.branch : def);
    nexusRpc<string[]>('github_branches', { repo })
      .then((b) => {
        if (alive && b.length) setBranches(b);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [repo, repos, creation.source]);

  const update = !!creation.source && creation.source.repo === repo && creation.source.path === path.trim();
  const files = useMemo(() => {
    const p = path.trim().replace(/^\/+/, '');
    const list = [p];
    if (!update && p.includes('/')) list.push(`${p.slice(0, p.lastIndexOf('/'))}/README.md`);
    return list;
  }, [path, update]);
  const pathOk = /^[A-Za-z0-9._\-/ ]+\.html?$/.test(path.trim()) && !path.includes('..');

  const send = async () => {
    setSending(true);
    setError('');
    try {
      const r = await nexusRpc<{ url: string; files: string[]; base: string }>('agents_build_github', {
        confirmed: true,
        repo,
        base,
        path: path.trim(),
        html: creation.html,
        title: creation.title,
        prompt: creation.prompt,
        kind: creation.kind,
        update,
      });
      rememberRepo(repo);
      setDone(r);
    } catch (e) {
      setError(say(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <GlassModal open={open} title="Send to GitHub" subtitle="As a pull request: your branches stay as they are until you merge it." onClose={onClose} preventClose={sending} unsaved={false} testId="agentai-gh-send" maxWidth="max-w-lg">
      {connected === false ? (
        <NotConnected goGithub={goGithub} />
      ) : done ? (
        <div className="aa-gh-done" data-testid="agentai-gh-done">
          <GitPullRequest size={22} aria-hidden="true" />
          <div>
            <b>Pull request opened</b>
            <p>
              {done.files.length === 1 ? '1 file' : `${done.files.length} files`} in one commit, into {done.base}. Merge it on GitHub when you like it.
            </p>
          </div>
          <GlassButton variant="primary" size="sm" icon={<ExternalLink size={14} />} onClick={() => openExternalUrl(done.url)}>
            Open on GitHub
          </GlassButton>
        </div>
      ) : (
        <div className="aa-gh">
          {loadError && (
            <p role="alert" className="ag-alert">
              {loadError}
            </p>
          )}
          {connected === null && !loadError && <p className="ag-hint">Asking GitHub…</p>}
          {connected && !repos.length && <p className="ag-hint">The token cannot write to any repository. Give it access in GitHub.</p>}
          {connected && repos.length > 0 && (
            <>
              <label className="aa-field">
                <span>Repository</span>
                <Pick testId="agentai-gh-repo" aria-label="Repository" value={repo} onChange={(e) => setRepo(e.target.value)}>
                  {repos.map((r) => (
                    <option key={r.full_name} value={r.full_name}>
                      {r.full_name}
                      {r.private ? ' · private' : ''}
                    </option>
                  ))}
                </Pick>
              </label>
              <label className="aa-field">
                <span>Into</span>
                <Pick testId="agentai-gh-base" aria-label="Branch" value={base} onChange={(e) => setBase(e.target.value)}>
                  {branches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </Pick>
              </label>
              <label className="aa-field">
                <span>File</span>
                <input data-testid="agentai-gh-path" className="aa-input" value={path} maxLength={200} spellCheck={false} onChange={(e) => setPath(e.target.value)} />
              </label>
              {!pathOk && <p className="ag-hint">The file name ends in .html and has only letters, numbers, dashes and slashes.</p>}
              <div className="aa-gh-files" aria-label="What goes">
                {files.map((f) => (
                  <span key={f}>
                    <FileCode size={13} aria-hidden="true" /> {f}
                    {update && f === path.trim() ? ' (updated)' : ''}
                  </span>
                ))}
              </div>
              {error && (
                <p role="alert" className="ag-alert">
                  {error}
                </p>
              )}
              <div className="aa-gh-bar">
                <GlassButton variant="secondary" onClick={onClose} disabled={sending}>
                  Cancel
                </GlassButton>
                <GlassButton variant="primary" testId="agentai-gh-approve" icon={<GitPullRequest size={15} />} loading={sending} disabled={!repo || !base || !pathOk || sending} onClick={send}>
                  Open pull request
                </GlassButton>
              </div>
            </>
          )}
        </div>
      )}
    </GlassModal>
  );
}

export function OpenFromGitHub({
  open,
  onClose,
  goGithub,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  goGithub: () => void;
  onPick: (file: Source & { content: string }) => void;
}) {
  const { connected, repos, error: loadError } = useRepos(open, false);
  const [repo, setRepo] = useState('');
  const [files, setFiles] = useState<string[] | null>(null);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!repos.length) return;
    setRepo((r) => r || repos.find((x) => x.full_name === lastRepo())?.full_name || repos[0].full_name);
  }, [repos]);
  const branch = repos.find((r) => r.full_name === repo)?.default_branch || 'main';
  useEffect(() => {
    if (!repo || !open) return;
    let alive = true;
    setFiles(null);
    setError('');
    nexusRpc<{ path: string; size: number }[]>('github_tree', { repo, branch })
      .then((t) => {
        if (alive) setFiles(t.filter((f) => /\.html?$/i.test(f.path) && f.size < 900_000).map((f) => f.path));
      })
      .catch((e) => {
        if (alive) {
          setFiles([]);
          setError(say(e));
        }
      });
    return () => {
      alive = false;
    };
  }, [repo, branch, open]);

  const shown = (files ?? []).filter((f) => f.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 200);
  const pick = async (path: string) => {
    setBusy(path);
    setError('');
    try {
      const f = await nexusRpc<{ content: string }>('github_file', { repo, path, branch });
      rememberRepo(repo);
      onPick({ repo, path, branch, content: f.content });
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <GlassModal open={open} title="Open from GitHub" subtitle="An HTML file comes into the Agent: change it, then send it back as a pull request." onClose={onClose} unsaved={false} testId="agentai-gh-open" maxWidth="max-w-lg">
      {connected === false ? (
        <NotConnected goGithub={goGithub} />
      ) : (
        <div className="aa-gh">
          {loadError && (
            <p role="alert" className="ag-alert">
              {loadError}
            </p>
          )}
          {connected === null && !loadError && <p className="ag-hint">Asking GitHub…</p>}
          {connected && repos.length > 0 && (
            <>
              <label className="aa-field">
                <span>Repository</span>
                <Pick testId="agentai-gh-open-repo" aria-label="Repository" value={repo} onChange={(e) => setRepo(e.target.value)}>
                  {repos.map((r) => (
                    <option key={r.full_name} value={r.full_name}>
                      {r.full_name}
                    </option>
                  ))}
                </Pick>
              </label>
              <input className="aa-input" aria-label="Find a file" placeholder="Find a file" value={find} onChange={(e) => setFind(e.target.value)} />
              <ul className="aa-gh-list" data-testid="agentai-gh-files">
                {files === null && <li className="ag-hint">Reading the repository…</li>}
                {files && !files.length && !error && <li className="ag-hint">No HTML files on {branch}.</li>}
                {shown.map((f) => (
                  <li key={f}>
                    <button type="button" disabled={!!busy} onClick={() => void pick(f)}>
                      <FileCode size={14} aria-hidden="true" />
                      <span>{f}</span>
                      {busy === f && <small>Opening…</small>}
                    </button>
                  </li>
                ))}
              </ul>
              {error && (
                <p role="alert" className="ag-alert">
                  {error}
                </p>
              )}
            </>
          )}
          {connected && !repos.length && <p className="ag-hint">The token cannot see any repository.</p>}
        </div>
      )}
    </GlassModal>
  );
}

export const GitHubIcon = Github;
