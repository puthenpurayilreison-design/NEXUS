/** Agent AI: Chat with the models of your AI services, an Agent that builds apps, websites,
 *  interfaces and 2D videos (agentai/), and Nexus Workflow, a team of agents that work together
 *  on one goal with GitHub (Multibrain). The engine does the work (agents/ in nexus-core); this page shows it live. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  Check,
  Star,
  ChevronRight,
  CircleDot,
  Code2,
  Compass,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitPullRequest,
  KeyRound,
  Lock,
  PenLine,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Users,
  X,
  RefreshCw,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { nexusRpc, openExternalUrl } from "../api/client";
import { AiMarkdown } from "../components/AiMarkdown";
import {
  ConfirmDialog,
  GlassButton,
  GlassModal,
  SegmentedGlassBar,
  isMotionDisabled,
} from "../components/GlassUI";
import { Group, Pick, Row, Stepper, SwitchRow } from "../components/Rows";
import { Win } from "../components/Win";
import { island } from "../island";
import { nexusAiStore } from "../api/aiService";
import { useHandoff } from "../utils/handoff";
import { BuildTab } from "./agentai/BuildTab";
import { ChatTab } from "./agentai/ChatTab";
import "../styles/agents.css";
import "../styles/agentai.css";

type Tab = "chat" | "agent" | "run" | "team" | "apis" | "github";
interface Preset {
  id: string;
  name: string;
  base_url: string;
  needs_key: boolean;
  keys_at: string;
}
interface Provider {
  id: string;
  name: string;
  preset: string;
  base_url: string;
  has_key: boolean;
}
interface Model {
  id: string;
  owner: string;
  context: number | null;
}
interface Member {
  role: Role;
  provider: string;
  model: string;
}
interface Team {
  members: Member[];
  double_check: boolean;
  parallel: number;
}
type Role = "planner" | "researcher" | "coder" | "writer" | "reviewer";
interface AgentView {
  key: string;
  role: Role;
  provider: string;
  model: string;
  status: string;
  task: string;
  calls: number;
  tokens_in: number;
  tokens_out: number;
  ms: number;
  last: string;
  /** When its current call began (ms since 1970). */
  since?: number | null;
  /** What is happening with its service, or why it could not answer. */
  note?: string;
}
interface Criterion {
  criterion?: string;
  met?: boolean;
  why?: string;
}
interface StepView {
  id: string;
  title: string;
  role: Role;
  depends_on: string[];
  instructions: string;
  done_when: string[];
  status: string;
  attempts: number;
  agent: string;
  result: string;
  files: { path: string; content: string }[];
  problems: string[];
  criteria: Criterion[];
  ms: number;
  since?: number | null;
}
interface FileDiff {
  path: string;
  added: boolean;
  additions: number;
  deletions: number;
  diff: string;
}
interface Action {
  id: string;
  kind: string;
  title: string;
  base: string;
  branch: string;
  files: FileDiff[];
  status: string;
  url: string | null;
  error: string | null;
}
interface RunView {
  id: string;
  goal: string;
  repo: string | null;
  branch: string | null;
  status: string;
  phase: string;
  started_at: string;
  finished_at: string | null;
  elapsed_ms: number;
  double_check: boolean;
  agents: AgentView[];
  steps: StepView[];
  answer: string | null;
  answer_review: string[];
  actions: Action[];
  log: { at_ms: number; who: string; text: string }[];
  error: string | null;
  tokens_in: number;
  tokens_out: number;
  multibrain?: string[];
}
interface RunRow {
  id: string;
  goal: string;
  status: string;
  created_at: string;
}
interface GhStatus {
  connected: boolean;
  login?: string;
  name?: string;
  avatar?: string;
}
interface Repo {
  full_name: string;
  private: boolean;
  description: string | null;
  default_branch: string;
  pushed_at: string | null;
  language: string | null;
  stars: number;
  can_push: boolean;
}
interface Issue {
  number: number;
  title: string;
  url: string;
  labels: string[] | null;
}

const ROLE: Record<Role, { name: string; icon: typeof Compass; job: string }> =
  {
    planner: {
      name: "Planner",
      icon: Compass,
      job: "Splits the goal into steps with clear checks",
    },
    researcher: {
      name: "Researcher",
      icon: Search,
      job: "Finds and explains facts, reads files",
    },
    coder: { name: "Coder", icon: Code2, job: "Writes complete files" },
    writer: { name: "Writer", icon: PenLine, job: "Writes text for people" },
    reviewer: {
      name: "Reviewer",
      icon: ShieldCheck,
      job: "Checks every result before it counts",
    },
  };
const ROLES: Role[] = ["planner", "researcher", "coder", "writer", "reviewer"];
const RUN_WORD: Record<string, string> = {
  planning: "Planning",
  working: "Working",
  finishing: "Finishing",
  done: "Done",
  needs_you: "Needs you",
  failed: "Stopped by an error",
  stopped: "Stopped",
};
const STEP_WORD: Record<string, string> = {
  waiting: "Waiting",
  working: "Working",
  redo: "Fixing",
  review: "Being checked",
  passed: "Passed",
  failed: "Did not pass",
  blocked: "Blocked",
};
const say = (e: unknown) =>
  e instanceof Error ? e.message : "Could not finish this action.";
const seconds = (ms: number) =>
  ms < 60_000
    ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
    : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
const tokens = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${(n / 1000).toFixed(1)}k`
      : String(n);
const finished = (v: RunView | null) => !!v?.finished_at;
const shortModel = (m: string) => m.split("/").pop() || m;
const notify = (msg: string, tone?: "success" | "error" | "info") =>
  island.alert({ kind: tone === "error" ? "error" : "agents", title: msg });
/** Answers and step results, with code blocks that can be saved like in NEXUS AI. */
const Md = ({ content }: { content: string }) => (
  <AiMarkdown
    content={content}
    onNotify={notify}
    onSaveSnippet={async (code, language) => {
      await nexusAiStore.saveCodeBlockToFile(code, language);
    }}
  />
);

export function Agents() {
  const [tab, setTab] = useState<Tab>("chat");
  const [agentSeed, setAgentSeed] = useState<{
    text: string;
    at: number;
  } | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [team, setTeam] = useState<Team | null>(null);
  const [gh, setGh] = useState<GhStatus | null>(null);
  const [repo, setRepo] = useState("");
  const [error, setError] = useState("");
  const [seed, setSeed] = useState<{ text: string; at: number } | null>(null);
  // Multibrain (the team builds itself) unless the person chose to set the team.
  const [auto, setAutoState] = useState(() => {
    try {
      return localStorage.getItem("nexus.multibrain.auto") !== "false";
    } catch {
      return true;
    }
  });
  const setAuto = (on: boolean) => {
    setAutoState(on);
    try {
      localStorage.setItem("nexus.multibrain.auto", String(on));
    } catch {
      /* the choice lasts for this window */
    }
  };
  useHandoff("agents", (h) => {
    if (h.text) {
      setSeed({ text: h.text, at: Date.now() });
      setTab("run");
    }
  });

  const loadProviders = useCallback(
    async () => setProviders(await nexusRpc<Provider[]>("agents_providers")),
    [],
  );
  useEffect(() => {
    void (async () => {
      try {
        const [p, list, t] = await Promise.all([
          nexusRpc<Preset[]>("agents_presets"),
          nexusRpc<Provider[]>("agents_providers"),
          nexusRpc<Team | null>("agents_team_get"),
        ]);
        setPresets(p);
        setProviders(list);
        setTeam(t ?? null);
        if (!list.length) setTab("apis");
      } catch (e) {
        setError(say(e));
      }
      nexusRpc<GhStatus>("github_status")
        .then(setGh)
        .catch(() => setGh({ connected: false }));
    })();
  }, []);

  return (
    <div className="fw">
      <Win
        testId="agents-page"
        left={<h2>Agent AI</h2>}
        middle={
          <SegmentedGlassBar<Tab>
            ariaLabel="Section"
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { id: "chat", label: "Chat", testId: "agentai-tab-chat" },
              { id: "agent", label: "Agent", testId: "agentai-tab-agent" },
              {
                id: "run",
                label: "Nexus Workflow",
                testId: "agentai-tab-workflow",
              },
              { id: "team", label: "Team" },
              { id: "apis", label: "APIs" },
              { id: "github", label: "GitHub" },
            ]}
          />
        }
        notices={
          error ? (
            <p role="alert" className="ag-alert">
              {error}
            </p>
          ) : undefined
        }
      >
        <div className="ag-body" data-tab={tab}>
          {tab === "chat" && (
            <ChatTab
              goApis={() => setTab("apis")}
              toAgent={(text) => {
                setAgentSeed({ text, at: Date.now() });
                setTab("agent");
              }}
              toWorkflow={(text) => {
                setSeed({ text, at: Date.now() });
                setTab("run");
              }}
            />
          )}
          {tab === "agent" && (
            <BuildTab
              seed={agentSeed}
              ready={providers.length > 0}
              goApis={() => setTab("apis")}
              goGithub={() => setTab("github")}
            />
          )}
          {tab === "run" && (
            <RunTab
              providers={providers}
              team={team}
              auto={auto}
              seed={seed}
              gh={gh}
              repo={repo}
              setRepo={setRepo}
              go={setTab}
            />
          )}
          {tab === "team" && (
            <TeamTab
              providers={providers}
              team={team}
              saved={setTeam}
              go={setTab}
              auto={auto}
              setAuto={setAuto}
            />
          )}
          {tab === "apis" && (
            <ApisTab
              presets={presets}
              providers={providers}
              reload={loadProviders}
            />
          )}
          {tab === "github" && (
            <GitHubTab
              gh={gh}
              setGh={setGh}
              useRepo={(r) => {
                setRepo(r);
                setTab("run");
              }}
            />
          )}
        </div>
      </Win>
    </div>
  );
}

// ───────────────────────────── Run ─────────────────────────────

function RunTab({
  providers,
  team,
  auto,
  seed,
  gh,
  repo,
  setRepo,
  go,
}: {
  providers: Provider[];
  team: Team | null;
  auto: boolean;
  seed: { text: string; at: number } | null;
  gh: GhStatus | null;
  repo: string;
  setRepo: (r: string) => void;
  go: (t: Tab) => void;
}) {
  const [goal, setGoal] = useState(seed?.text ?? "");
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [view, setView] = useState<RunView | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState<RunRow | null>(null);
  const openId = useRef<string | null>(null);
  // A question handed over from NEXUS AI opens a fresh run with it written in.
  useEffect(() => {
    if (!seed) return;
    openId.current = null;
    setView(null);
    setGoal(seed.text);
  }, [seed]);

  const loadRuns = useCallback(
    async () => setRuns(await nexusRpc<RunRow[]>("agents_runs")),
    [],
  );
  useEffect(() => {
    loadRuns().catch(() => {});
  }, [loadRuns]);
  useEffect(() => {
    if (gh?.connected)
      nexusRpc<Repo[]>("github_repos")
        .then(setRepos)
        .catch(() => {});
  }, [gh?.connected]);

  // Live: one request every 0.35 s while the team works, none after.
  useEffect(() => {
    if (!view || finished(view)) return;
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const v = await nexusRpc<RunView>("agents_run_status", { id: view.id });
        if (!alive || openId.current !== v.id) return;
        setView(v);
        if (finished(v)) {
          await loadRuns();
          island.alert({
            kind:
              v.status === "done"
                ? "agents"
                : v.status === "needs_you"
                  ? "warning"
                  : "error",
            title:
              v.status === "done"
                ? "The team is done, everything checked"
                : (RUN_WORD[v.status] ?? "Finished"),
          });
        }
      } catch (e) {
        if (alive) setError(say(e));
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [view, loadRuns]);

  const open = async (id: string) => {
    setError("");
    openId.current = id;
    try {
      setView(await nexusRpc<RunView>("agents_run_status", { id }));
    } catch (e) {
      setError(say(e));
    }
  };
  const start = async () => {
    if (!auto && !team) return;
    setBusy(true);
    setError("");
    try {
      const v = await nexusRpc<RunView>(
        "agents_run_start",
        auto
          ? { goal, repo: repo || null, auto: true }
          : { goal, repo: repo || null, team },
      );
      openId.current = v.id;
      setView(v);
      setGoal("");
      await loadRuns();
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  const act = (fn: () => Promise<unknown>) => {
    setError("");
    void fn().catch((e) => setError(say(e)));
  };

  const ready = providers.length > 0 && (auto || !!team);
  return (
    <div className="ag-run">
      <aside className="ag-history" aria-label="Runs">
        <button
          type="button"
          className="ag-new"
          data-on={!view || undefined}
          onClick={() => {
            openId.current = null;
            setView(null);
          }}
        >
          <Plus size={15} /> New run
        </button>
        <ul data-testid="agents-runs">
          {runs.map((row) => {
            // The open run shows its state now, not the one saved when the list was read.
            const r =
              view?.id === row.id ? { ...row, status: view.status } : row;
            return (
              <li key={r.id} data-on={view?.id === r.id || undefined}>
                <button type="button" onClick={() => open(r.id)}>
                  <i className="ag-dot" data-s={r.status} aria-hidden="true" />
                  <span>
                    <strong>{r.goal}</strong>
                    <small>
                      {RUN_WORD[r.status] ?? r.status} ·{" "}
                      {new Date(r.created_at).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                      })}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  className="ag-x"
                  aria-label={`Delete ${r.goal}`}
                  onClick={() => setRemove(r)}
                >
                  <X size={13} />
                </button>
              </li>
            );
          })}
          {!runs.length && <li className="ag-none">Your runs appear here.</li>}
        </ul>
      </aside>

      <section className="ag-stage">
        {error && (
          <p role="alert" className="ag-alert">
            {error}
          </p>
        )}
        {!view ? (
          <div className="ag-compose">
            <h3>What should the team do?</h3>
            <p>
              A planner splits the goal into steps, the agents work at the same
              time where they can, and a reviewer checks every result before it
              counts.
            </p>
            <textarea
              data-testid="agents-goal"
              value={goal}
              maxLength={8000}
              placeholder="For example: read the README and the settings page, then add a dark-mode switch with tests."
              onChange={(e) => setGoal(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  (e.metaKey || e.ctrlKey) &&
                  ready &&
                  goal.trim().length >= 8 &&
                  !busy
                )
                  void start();
              }}
            />
            <div className="ag-compose-bar">
              {gh?.connected ? (
                <label>
                  <GitBranch size={15} aria-hidden="true" />
                  <Pick
                    testId="agents-repo"
                    aria-label="Repository"
                    value={repo}
                    onChange={(e) => setRepo(e.target.value)}
                  >
                    <option value="">No repository</option>
                    {repo && !repos.some((r) => r.full_name === repo) && (
                      <option value={repo}>{repo}</option>
                    )}
                    {repos.map((r) => (
                      <option key={r.full_name} value={r.full_name}>
                        {r.full_name}
                      </option>
                    ))}
                  </Pick>
                </label>
              ) : (
                <button
                  type="button"
                  className="rw-btn"
                  onClick={() => go("github")}
                >
                  <GitBranch size={15} /> Connect GitHub
                </button>
              )}
              <TeamFaces
                team={auto ? null : team}
                auto={auto}
                onEdit={() => go("team")}
              />
              <GlassButton
                variant="primary"
                testId="agents-start"
                disabled={!ready || goal.trim().length < 8 || busy}
                loading={busy}
                onClick={start}
              >
                Start
              </GlassButton>
            </div>
            {!providers.length && (
              <Row
                title="Add an AI service first"
                note="Paste a key from NVIDIA, OpenRouter, Groq or another service, or use Ollama on this computer."
              >
                <button className="rw-btn" onClick={() => go("apis")}>
                  Add
                </button>
              </Row>
            )}
            {providers.length > 0 && !auto && !team && (
              <Row
                title="Choose your team"
                note="Pick a model for each role once; NEXUS keeps it."
              >
                <button className="rw-btn" onClick={() => go("team")}>
                  Choose
                </button>
              </Row>
            )}
            {repo && (
              <small className="ag-hint">
                The agents read {repo}. Changes become a draft pull request only
                after you press Approve.
              </small>
            )}
          </div>
        ) : (
          <RunLive
            view={view}
            providers={providers}
            act={act}
            setView={setView}
          />
        )}
      </section>
      <ConfirmDialog
        open={!!remove}
        title="Delete this run?"
        message="Its steps and answer will be removed from NEXUS. Anything already on GitHub stays there."
        confirmLabel="Delete"
        onCancel={() => setRemove(null)}
        onConfirm={() => {
          const r = remove;
          setRemove(null);
          if (r)
            act(async () => {
              await nexusRpc("agents_run_delete", { id: r.id });
              if (view?.id === r.id) setView(null);
              await loadRuns();
            });
        }}
      />
    </div>
  );
}

function TeamFaces({
  team,
  auto,
  onEdit,
}: {
  team: Team | null;
  auto: boolean;
  onEdit: () => void;
}) {
  if (auto) {
    return (
      <button
        type="button"
        className="ag-faces ag-mb"
        onClick={onEdit}
        aria-label="How Multibrain builds the team"
        data-testid="agents-team-faces"
      >
        <i data-role="planner">
          <Brain size={13} />
        </i>
        <span>Multibrain · team builds itself</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className="ag-faces"
      onClick={onEdit}
      aria-label="Edit the team"
      data-testid="agents-team-faces"
    >
      {(team?.members ?? []).map((m, i) => {
        const I = ROLE[m.role].icon;
        return (
          <i
            key={i}
            data-role={m.role}
            title={`${ROLE[m.role].name}: ${m.model}`}
          >
            <I size={13} />
          </i>
        );
      })}
      <span>
        {team
          ? `${team.members.length} agents${team.double_check ? " · double check" : ""}`
          : "No team yet"}
      </span>
    </button>
  );
}

/** The time now, again every 0.25 s while `on`: live clocks between two answers of the engine. */
function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** Which agents are on a step now: their task names it ("Step s2 …", "Checking s2"). */
const onStep = (agents: AgentView[], id: string) =>
  agents.filter(
    (a) =>
      a.status === "working" && new RegExp(`(^|\\s)${id}(\\s|$)`).test(a.task),
  );

function RunLive({
  view,
  providers,
  act,
  setView,
}: {
  view: RunView;
  providers: Provider[];
  act: (fn: () => Promise<unknown>) => void;
  setView: (v: RunView) => void;
}) {
  const [openStep, setOpenStep] = useState<string | null>(null);
  const live = !finished(view);
  const [showLog, setShowLog] = useState(live);
  const now = useNow(live);
  // The engine's time plus what passed since its last answer, so the clock runs smoothly.
  const seen = useRef({ id: view.id, ms: view.elapsed_ms, at: Date.now() });
  if (seen.current.id !== view.id || seen.current.ms !== view.elapsed_ms)
    seen.current = { id: view.id, ms: view.elapsed_ms, at: Date.now() };
  const elapsed = live
    ? seen.current.ms + Math.max(0, now - seen.current.at)
    : view.elapsed_ms;
  const busy = view.agents.filter((a) => a.status === "working");
  // Models you can give an agent while it works: your chat models and those of the team.
  const [chatModels, setChatModels] = useState<ChatModelItem[]>([]);
  useEffect(() => {
    if (live)
      nexusRpc<ChatModelItem[]>("agents_chat_models")
        .then(setChatModels)
        .catch(() => {});
  }, [live]);
  const swapChoices = useMemo(() => {
    const out = new Map<string, string>();
    for (const m of chatModels)
      out.set(m.id, `${shortModel(m.model)} · ${m.provider_name}`);
    for (const a of view.agents) {
      const id = `api:${a.provider}:${a.model}`;
      if (!out.has(id))
        out.set(
          id,
          `${shortModel(a.model)} · ${providers.find((p) => p.id === a.provider)?.name ?? "Removed service"}`,
        );
    }
    return [...out.entries()];
  }, [chatModels, view.agents, providers]);
  const [swapping, setSwapping] = useState("");
  const swap = async (agent: string, model: string) => {
    setSwapping(agent);
    try {
      setView(
        await nexusRpc<RunView>("agents_run_swap", {
          run: view.id,
          agent,
          model,
        }),
      );
      island.alert({
        kind: "agents",
        title: "New model: the work goes on with it",
      });
    } catch (e) {
      island.alert({ kind: "error", title: say(e) });
    } finally {
      setSwapping("");
    }
  };
  const passed = view.steps.filter((s) => s.status === "passed").length;
  const total = view.steps.length;
  const providerName = (id: string) =>
    providers.find((p) => p.id === id)?.name ?? "Removed service";
  const motionOff = isMotionDisabled();
  return (
    <div
      className="ag-live"
      data-testid="agents-live"
      data-status={view.status}
    >
      <header className="ag-head">
        <div>
          <span
            className="ag-pill"
            data-s={view.status}
            data-testid="agents-status"
          >
            {live && <i aria-hidden="true" />}
            {RUN_WORD[view.status] ?? view.status}
          </span>
          <h3>{view.goal}</h3>
          <small>
            {view.phase}
            {view.repo
              ? ` · ${view.repo}${view.branch ? ` (${view.branch})` : ""}`
              : ""}
          </small>
        </div>
        {live && (
          <GlassButton
            icon={<Square size={13} />}
            testId="agents-stop"
            onClick={() =>
              act(() => nexusRpc("agents_run_stop", { id: view.id }))
            }
          >
            Stop
          </GlassButton>
        )}
      </header>

      {!!view.multibrain?.length && (
        <details className="ag-why" data-testid="agents-multibrain-why">
          <summary>
            <Brain size={15} /> Multibrain built this team
          </summary>
          <ul>
            {view.multibrain.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="ag-stats" aria-label="Run summary">
        <Stat
          label="Steps passed"
          value={total ? `${passed}/${total}` : "–"}
          ring={total ? passed / total : 0}
        />
        <Stat label="Time" value={seconds(elapsed)} />
        <Stat
          label="Tokens"
          value={tokens(view.tokens_in + view.tokens_out)}
          note={`${tokens(view.tokens_in)} in · ${tokens(view.tokens_out)} out`}
        />
        <Stat
          label="Checks"
          value={view.double_check ? "Double" : "Single"}
          note={`${view.agents.filter((a) => a.role === "reviewer").length} reviewer${view.agents.filter((a) => a.role === "reviewer").length === 1 ? "" : "s"}`}
        />
      </div>

      {live && (
        <div className="ag-now" data-testid="agents-now" aria-live="polite">
          <span className="ag-now-label">Now</span>
          {busy.length ? (
            busy.map((a) => {
              const I = ROLE[a.role].icon;
              return (
                <span key={a.key} className="ag-now-item" data-role={a.role}>
                  <i className="ag-avatar" data-role={a.role}>
                    <I size={12} />
                  </i>
                  <b>{ROLE[a.role].name}</b>
                  <span>{a.task}</span>
                  <em>{a.since ? seconds(Math.max(0, now - a.since)) : ""}</em>
                </span>
              );
            })
          ) : (
            <span className="ag-now-item">
              <span>{view.phase}</span>
            </span>
          )}
        </div>
      )}
      {total > 0 && (
        <ol
          className="ag-flow"
          aria-label="Steps at a glance"
          data-testid="agents-flow"
        >
          {view.steps.map((s) => (
            <li
              key={s.id}
              data-s={s.status}
              title={`${s.id} · ${s.title} · ${STEP_WORD[s.status] ?? s.status}`}
            >
              <span>{s.id}</span>
            </li>
          ))}
        </ol>
      )}

      <div className="ag-agents" data-testid="agents-cards">
        {view.agents.map((a) => {
          const I = ROLE[a.role].icon;
          return (
            <motion.article
              key={a.key}
              className="ag-agent"
              data-role={a.role}
              data-s={a.status}
              layout={!motionOff}
            >
              <header>
                <i className="ag-avatar">
                  <I size={16} />
                </i>
                <div>
                  <strong>{ROLE[a.role].name}</strong>
                  <small title={a.model}>
                    {shortModel(a.model)} · {providerName(a.provider)}
                  </small>
                </div>
                <span className="ag-state" aria-label={a.status}>
                  {a.status === "working"
                    ? `Working${a.since ? ` · ${seconds(Math.max(0, now - a.since))}` : ""}`
                    : a.status === "error"
                      ? "Error"
                      : "Ready"}
                </span>
              </header>
              <p className="ag-task">
                {a.task || (a.last ? a.last : ROLE[a.role].job)}
              </p>
              {a.note && (
                <p
                  className="ag-note"
                  data-testid={`agents-note-${a.key}`}
                  data-tone={
                    a.status === "error" || a.note.startsWith("Could not")
                      ? "bad"
                      : a.note.startsWith("Now uses")
                        ? "good"
                        : "warn"
                  }
                >
                  {a.note}
                </p>
              )}
              {live && (
                <label
                  className="ag-swap"
                  data-urgent={
                    a.status === "error" ||
                    (a.status === "working" &&
                      (!!a.note || (!!a.since && now - a.since > 60_000))) ||
                    undefined
                  }
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  <span>Change model</span>
                  <select
                    data-testid={`agents-swap-${a.key}`}
                    aria-label={`Another model for the ${ROLE[a.role].name}`}
                    value=""
                    disabled={swapping === a.key}
                    onChange={(e) =>
                      e.target.value && void swap(a.key, e.target.value)
                    }
                  >
                    <option value="">Change model…</option>
                    {swapChoices
                      .filter(([id]) => id !== `api:${a.provider}:${a.model}`)
                      .map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <footer>
                <span>
                  {a.calls} call{a.calls === 1 ? "" : "s"}
                </span>
                <span>{tokens(a.tokens_in + a.tokens_out)} tokens</span>
                <span>{a.ms ? seconds(a.ms) : "–"}</span>
              </footer>
            </motion.article>
          );
        })}
      </div>

      {total > 0 && (
        <Group title="Steps" testId="agents-steps">
          <ol className="ag-steps">
            {view.steps.map((s) => {
              const I = ROLE[s.role]?.icon ?? CircleDot;
              const expanded = openStep === s.id;
              return (
                <li key={s.id} data-s={s.status}>
                  <button
                    type="button"
                    className="ag-step"
                    aria-expanded={expanded}
                    onClick={() => setOpenStep(expanded ? null : s.id)}
                  >
                    <i className="ag-node" aria-hidden="true">
                      {s.status === "passed" ? (
                        <Check size={12} />
                      ) : s.status === "failed" || s.status === "blocked" ? (
                        <X size={12} />
                      ) : (
                        <I size={12} />
                      )}
                    </i>
                    <span>
                      <strong>{s.title}</strong>
                      <small>
                        {ROLE[s.role]?.name ?? s.role} ·{" "}
                        {STEP_WORD[s.status] ?? s.status}
                        {s.attempts > 1 ? ` · try ${s.attempts} of 3` : ""}
                        {s.depends_on.length && s.status === "waiting"
                          ? ` · after ${s.depends_on.join(", ")}`
                          : ""}
                        {s.ms
                          ? ` · ${seconds(s.ms)}`
                          : live &&
                              s.since &&
                              !["passed", "failed", "blocked"].includes(
                                s.status,
                              )
                            ? ` · ${seconds(Math.max(0, now - s.since))}`
                            : ""}
                      </small>
                    </span>
                    {live && (
                      <span
                        className="ag-step-who"
                        aria-label="Agents on this step"
                      >
                        {onStep(view.agents, s.id).map((a) => {
                          const A = ROLE[a.role].icon;
                          return (
                            <i
                              key={a.key}
                              className="ag-avatar"
                              data-role={a.role}
                              title={`${ROLE[a.role].name}: ${a.model}`}
                            >
                              <A size={11} />
                            </i>
                          );
                        })}
                      </span>
                    )}
                    <ChevronRight
                      size={15}
                      className="ag-chev"
                      aria-hidden="true"
                    />
                  </button>
                  <ul className="ag-criteria" aria-label="Done when">
                    {s.done_when.map((c, i) => {
                      const r = s.criteria[i];
                      const state =
                        r?.met === true
                          ? "met"
                          : r?.met === false
                            ? "missed"
                            : "open";
                      return (
                        <li key={i} data-c={state} title={r?.why || undefined}>
                          {state === "met" ? (
                            <Check size={12} />
                          ) : state === "missed" ? (
                            <X size={12} />
                          ) : (
                            <CircleDot size={12} />
                          )}
                          {c}
                        </li>
                      );
                    })}
                  </ul>
                  <AnimatePresence initial={false}>
                    {expanded && (
                      <motion.div
                        className="ag-step-body"
                        initial={motionOff ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                      >
                        <p className="ag-instr">{s.instructions}</p>
                        {s.problems.length > 0 && (
                          <ul className="ag-problems">
                            {s.problems.map((p, i) => (
                              <li key={i}>{p}</li>
                            ))}
                          </ul>
                        )}
                        {s.result && <Md content={s.result} />}
                        {s.files.map((f) => (
                          <details key={f.path} className="ag-file">
                            <summary>
                              <FileCode2 size={14} /> {f.path}
                            </summary>
                            <pre>
                              <code>{f.content}</code>
                            </pre>
                          </details>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </li>
              );
            })}
          </ol>
        </Group>
      )}

      {view.answer && (
        <Group
          title="Answer"
          testId="agents-answer"
          end={
            <span
              className="ag-verdict"
              data-ok={
                view.answer_review.length === 1 &&
                view.answer_review[0].startsWith("Checked")
                  ? "true"
                  : "false"
              }
            >
              <ShieldCheck size={14} />
              {view.answer_review.length === 1 &&
              view.answer_review[0].startsWith("Checked")
                ? "Checked"
                : "Not fully checked"}
            </span>
          }
        >
          <div className="ag-answer">
            <Md content={view.answer} />
            {!(
              view.answer_review.length === 1 &&
              view.answer_review[0].startsWith("Checked")
            ) &&
              view.answer_review.length > 0 && (
                <ul className="ag-problems">
                  {view.answer_review.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              )}
          </div>
        </Group>
      )}
      {view.status === "needs_you" && (
        <p className="ag-needs" data-testid="agents-needs-you">
          Some steps did not pass the checks, so this is not presented as done.
          Open the red steps to read why, then start a new run with a clearer
          goal or a stronger model.
        </p>
      )}
      {view.error && (
        <p role="alert" className="ag-alert">
          {view.error}
        </p>
      )}

      {view.actions.map((a) => (
        <PullRequestCard key={a.id} run={view} action={a} onDone={setView} />
      ))}

      <button
        type="button"
        className="ag-log-btn"
        aria-expanded={showLog}
        onClick={() => setShowLog((v) => !v)}
      >
        {showLog ? "Hide activity" : `Show activity (${view.log.length})`}
      </button>
      {showLog && (
        <ol className="ag-log" data-testid="agents-log">
          {view.log.map((l, i) => (
            <li key={i}>
              <time>{seconds(l.at_ms)}</time>
              <b>{l.who}</b>
              <span>{l.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  note,
  ring,
}: {
  label: string;
  value: string;
  note?: string;
  ring?: number;
}) {
  return (
    <div className="ag-stat">
      {ring !== undefined && (
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15" />
          <circle
            cx="18"
            cy="18"
            r="15"
            style={{
              strokeDasharray: `${Math.max(0, Math.min(1, ring)) * 94.25} 94.25`,
            }}
          />
        </svg>
      )}
      <div>
        <strong>{value}</strong>
        <small>{label}</small>
        {note && <em>{note}</em>}
      </div>
    </div>
  );
}

function PullRequestCard({
  run,
  action,
  onDone,
}: {
  run: RunView;
  action: Action;
  onDone: (v: RunView) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async (cmd: "agents_action_approve" | "agents_action_discard") => {
    setBusy(true);
    setError("");
    try {
      const v = await nexusRpc<RunView>(cmd, {
        run: run.id,
        action: action.id,
      });
      onDone(v);
      const after = v.actions.find((a) => a.id === action.id);
      if (after?.status === "done")
        island.alert({ kind: "agents", title: "Draft pull request opened" });
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  const add = action.files.reduce((n, f) => n + f.additions, 0);
  const del = action.files.reduce((n, f) => n + f.deletions, 0);
  return (
    <section className="ag-pr" data-testid="agents-pr" data-s={action.status}>
      <header>
        <i>
          <GitPullRequest size={18} />
        </i>
        <div>
          <strong>{action.title}</strong>
          <small>
            {action.files.length} file{action.files.length === 1 ? "" : "s"} ·{" "}
            <b className="ag-add">+{add}</b> <b className="ag-del">−{del}</b> ·{" "}
            {action.branch} → {action.base}
          </small>
        </div>
      </header>
      <ul className="ag-diffs">
        {action.files.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              aria-expanded={open === f.path}
              onClick={() => setOpen(open === f.path ? null : f.path)}
            >
              <FileCode2 size={14} />
              <span>{f.path}</span>
              {f.added && <em>New</em>}
              <b className="ag-add">+{f.additions}</b>
              <b className="ag-del">−{f.deletions}</b>
            </button>
            {open === f.path && (
              <pre className="ag-diff" data-testid="agents-diff">
                {f.diff.split("\n").map((l, i) => (
                  <span
                    key={i}
                    data-d={
                      l.startsWith("+++") || l.startsWith("---")
                        ? "h"
                        : l[0] === "+"
                          ? "a"
                          : l[0] === "-"
                            ? "d"
                            : l.startsWith("@@")
                              ? "h"
                              : undefined
                    }
                  >
                    {l || " "}
                    {"\n"}
                  </span>
                ))}
              </pre>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="ag-alert">
          {error}
        </p>
      )}
      {action.error && (
        <p role="alert" className="ag-alert">
          {action.error}
        </p>
      )}
      <footer>
        {action.status === "done" && action.url ? (
          <GlassButton
            variant="primary"
            icon={<ExternalLink size={15} />}
            onClick={() => openExternalUrl(action.url!)}
          >
            Open on GitHub
          </GlassButton>
        ) : action.status === "discarded" ? (
          <small>Discarded. Nothing was sent to GitHub.</small>
        ) : (
          <>
            <small>
              Nothing is sent to GitHub until you approve. It opens as a draft
              on a new branch; your main branch is not touched.
            </small>
            <GlassButton
              testId="agents-discard"
              disabled={busy || action.status === "working"}
              onClick={() => go("agents_action_discard")}
            >
              Discard
            </GlassButton>
            <GlassButton
              variant="primary"
              testId="agents-approve"
              loading={busy || action.status === "working"}
              disabled={busy}
              onClick={() => go("agents_action_approve")}
            >
              {action.status === "failed" ? "Try again" : "Approve"}
            </GlassButton>
          </>
        )}
      </footer>
    </section>
  );
}

// ───────────────────────────── Team ─────────────────────────────

const DEFAULT_ROLES: Role[] = ["planner", "researcher", "coder", "reviewer"];

interface AutoTeam {
  team: Team;
  why: string[];
  /** The job of each member, in the same order. */
  slots: string[];
  /** Agent AI › Agent: builder and design reviewer. */
  agent: Member[];
  /** Jobs you gave to a model: job → api:<service>:<model>. */
  pins: Record<string, string>;
}
interface ChatModelItem {
  id: string;
  model: string;
  provider: string;
  provider_name: string;
}
/** Every job, with its role (for the icon) and what it does. */
const JOBS: {
  slot: string;
  role: Role;
  name: string;
  job: string;
  agent?: boolean;
}[] = [
  {
    slot: "planner",
    role: "planner",
    name: "Planner",
    job: "Splits the goal into steps",
  },
  {
    slot: "researcher",
    role: "researcher",
    name: "Researcher",
    job: "Finds facts, reads files",
  },
  { slot: "coder", role: "coder", name: "Coder", job: "Writes the files" },
  {
    slot: "writer",
    role: "writer",
    name: "Writer",
    job: "Writes text for people",
  },
  {
    slot: "reviewer",
    role: "reviewer",
    name: "Reviewer",
    job: "Checks every result",
  },
  {
    slot: "reviewer2",
    role: "reviewer",
    name: "Second reviewer",
    job: "Must agree with the first",
  },
  {
    slot: "check_researcher",
    role: "researcher",
    name: "Double check: researcher",
    job: "Does each step again on its own",
  },
  {
    slot: "check_coder",
    role: "coder",
    name: "Double check: coder",
    job: "Writes each file again on its own",
  },
  {
    slot: "coder2",
    role: "coder",
    name: "Second coder",
    job: "Takes code steps in turn with the first",
  },
  {
    slot: "researcher2",
    role: "researcher",
    name: "Second researcher",
    job: "Takes research steps in turn with the first",
  },
  {
    slot: "writer2",
    role: "writer",
    name: "Second writer",
    job: "Takes writing steps in turn with the first",
  },
  {
    slot: "builder",
    role: "coder",
    name: "Builder",
    job: "Builds apps, websites and videos",
    agent: true,
  },
  {
    slot: "design_reviewer",
    role: "reviewer",
    name: "Design reviewer",
    job: "Checks what the builder made",
    agent: true,
  },
];

function TeamTab(props: {
  providers: Provider[];
  team: Team | null;
  saved: (t: Team) => void;
  go: (t: Tab) => void;
  auto: boolean;
  setAuto: (on: boolean) => void;
}) {
  const { auto, setAuto, providers, go } = props;
  return (
    <div className="ag-pane ag-team">
      <Group
        title="Mode"
        note={
          auto
            ? "NEXUS picks a model for each role from the models you chose for the chat (or the best ones of your services), splits the goal into steps and lets the agents work together. Reviewers come from another model family than the workers."
            : "You choose the service and model of every agent."
        }
      >
        <SwitchRow
          title="Multibrain"
          note="The team builds itself and splits the work"
          on={auto}
          testId="agents-multibrain"
          onChange={setAuto}
        />
      </Group>
      {auto ? (
        providers.length ? (
          <AutoPreview providers={providers} />
        ) : (
          <Group title="Team">
            <Row
              title="Add an AI service first"
              note="Multibrain needs at least one model to work with."
            >
              <button className="rw-btn" onClick={() => go("apis")}>
                Add
              </button>
            </Row>
          </Group>
        )
      ) : (
        <CustomTeam {...props} />
      )}
    </div>
  );
}

/** The team Multibrain builds, and for every job a menu: Automatic, or the model you choose. */
function AutoPreview({ providers }: { providers: Provider[] }) {
  const [auto, setAuto] = useState<AutoTeam | null>(null);
  const [models, setModels] = useState<ChatModelItem[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");
  const load = useCallback(() => {
    setError("");
    setAuto(null);
    nexusRpc<AutoTeam>("agents_auto_team")
      .then(setAuto)
      .catch((e) => setError(say(e)));
    nexusRpc<ChatModelItem[]>("agents_chat_models")
      .then(setModels)
      .catch(() => setModels([]));
  }, []);
  useEffect(load, [load]);
  const name = (id: string) => providers.find((p) => p.id === id)?.name ?? "";
  const pin = async (slot: string, model: string | null) => {
    setSaving(slot);
    setError("");
    try {
      setAuto(await nexusRpc<AutoTeam>("agents_team_pin", { slot, model }));
    } catch (e) {
      setError(say(e));
    } finally {
      setSaving("");
    }
  };
  // What a job can be given: your chat models and every model already in the team.
  const choices = useMemo(() => {
    const out = new Map<string, string>();
    for (const m of models)
      out.set(m.id, `${shortModel(m.model)} · ${m.provider_name}`);
    for (const m of [...(auto?.team.members ?? []), ...(auto?.agent ?? [])]) {
      const id = `api:${m.provider}:${m.model}`;
      if (!out.has(id))
        out.set(id, `${shortModel(m.model)} · ${name(m.provider)}`);
    }
    for (const id of Object.values(auto?.pins ?? {})) {
      if (!out.has(id))
        out.set(
          id,
          `${shortModel(id.split(":").slice(2).join(":"))} · ${name(id.split(":")[1])}`,
        );
    }
    return [...out.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, auto, providers]);
  const memberOf = (slot: string): Member | undefined => {
    if (!auto) return undefined;
    if (slot === "builder") return auto.agent[0];
    if (slot === "design_reviewer") return auto.agent[1];
    const i = auto.slots.indexOf(slot);
    return i >= 0 ? auto.team.members[i] : undefined;
  };
  const pinned = Object.keys(auto?.pins ?? {}).length;
  const row = (j: (typeof JOBS)[number]) => {
    const m = memberOf(j.slot);
    const mine = auto?.pins[j.slot];
    const I = ROLE[j.role].icon;
    return (
      <Row
        key={j.slot}
        title={
          <>
            {j.name}
            {mine && <em className="ag-mine">Chosen by you</em>}
          </>
        }
        note={
          m
            ? `${shortModel(m.model)} · ${name(m.provider)}`
            : `Off now: choose a model to add this job`
        }
        icon={
          <i className="ag-avatar" data-role={j.role}>
            <I size={16} />
          </i>
        }
      >
        <Pick
          testId={`agents-job-${j.slot}`}
          aria-label={`Model for ${j.name}`}
          value={mine ?? "auto"}
          disabled={saving === j.slot || !auto}
          onChange={(e) =>
            void pin(j.slot, e.target.value === "auto" ? null : e.target.value)
          }
        >
          <option value="auto">Automatic</option>
          {choices.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Pick>
      </Row>
    );
  };
  return (
    <>
      <Group
        title="Who does which job"
        testId="agents-auto-team"
        end={
          <span className="ag-bar-end">
            {pinned > 0 && (
              <button
                type="button"
                className="rw-btn"
                data-testid="agents-jobs-reset"
                title={`${pinned} ${pinned === 1 ? "job" : "jobs"} chosen by you`}
                onClick={async () => {
                  for (const slot of Object.keys(auto?.pins ?? {}))
                    await pin(slot, null);
                }}
              >
                All automatic
              </button>
            )}
            <button className="rw-btn" onClick={load}>
              Check again
            </button>
          </span>
        }
        note={
          auto
            ? `${auto.why.join(" ")}${choices.length <= 1 ? " More models here: in APIs, open a service and press “Use in Chat” on the ones you want." : ""}`
            : undefined
        }
      >
        {!auto && !error && <Row title="Looking at your models…" />}
        {error && <Row title={error} />}
        {auto && JOBS.filter((j) => !j.agent).map(row)}
      </Group>
      {auto && (
        <Group
          title="Agent AI › Agent"
          note="The builder makes apps, websites, interfaces and videos; the design reviewer, better from another model family, checks them."
        >
          {JOBS.filter((j) => j.agent).map(row)}
        </Group>
      )}
    </>
  );
}

function CustomTeam({
  providers,
  team,
  saved,
  go,
}: {
  providers: Provider[];
  team: Team | null;
  saved: (t: Team) => void;
  go: (t: Tab) => void;
}) {
  const first = providers[0]?.id ?? "";
  const [draft, setDraft] = useState<Team>(
    () =>
      team ?? {
        members: DEFAULT_ROLES.map((role) => ({
          role,
          provider: first,
          model: "",
        })),
        double_check: false,
        parallel: 2,
      },
  );
  const [models, setModels] = useState<Record<string, Model[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const want = useMemo(
    () => [...new Set(draft.members.map((m) => m.provider).filter(Boolean))],
    [draft.members],
  );
  useEffect(() => {
    want.forEach((id) => {
      if (models[id]) return;
      setModels((m) => ({ ...m, [id]: [] }));
      nexusRpc<Model[]>("agents_models", { id })
        .then((list) => setModels((m) => ({ ...m, [id]: list })))
        .catch(() => {});
    });
  }, [want, models]);
  if (!providers.length) {
    return (
      <div className="ag-sub">
        <Group title="Team">
          <Row
            title="Add an AI service first"
            note="Every agent needs a service and a model."
          >
            <button className="rw-btn" onClick={() => go("apis")}>
              Add
            </button>
          </Row>
        </Group>
      </div>
    );
  }
  const set = (i: number, m: Partial<Member>) => {
    setNote("");
    setDraft((d) => ({
      ...d,
      members: d.members.map((x, j) => (j === i ? { ...x, ...m } : x)),
    }));
  };
  const add = (role: Role) => {
    setNote("");
    setDraft((d) => ({
      ...d,
      members: [
        ...d.members,
        {
          role,
          provider: d.members.find((m) => m.role === role)?.provider ?? first,
          model: d.members.find((m) => m.role === role)?.model ?? "",
        },
      ],
    }));
  };
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await nexusRpc("agents_team_save", { team: draft });
      saved(draft);
      setNote("Saved.");
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  const count = (r: Role) => draft.members.filter((m) => m.role === r).length;
  return (
    <div className="ag-sub">
      <Group
        title="Agents"
        testId="agents-team"
        note="Different models for workers and reviewers catch more mistakes: a reviewer is strongest when it does not think like the worker."
      >
        {draft.members.map((m, i) => {
          const I = ROLE[m.role].icon;
          const list = models[m.provider] ?? [];
          return (
            <div className="rw-row ag-member" key={i} data-role={m.role}>
              <i className="ag-avatar">
                <I size={16} />
              </i>
              <div className="rw-text">
                <strong>{ROLE[m.role].name}</strong>
                <small>{ROLE[m.role].job}</small>
              </div>
              <div className="rw-end ag-member-pick">
                <Pick
                  aria-label={`Service of the ${ROLE[m.role].name}`}
                  value={m.provider}
                  onChange={(e) => set(i, { provider: e.target.value })}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Pick>
                <input
                  className="ag-input"
                  list={`ag-models-${m.provider}`}
                  aria-label={`Model of the ${ROLE[m.role].name}`}
                  data-testid={`agents-model-${i}`}
                  placeholder={list.length ? "Choose a model" : "Model name"}
                  value={m.model}
                  onChange={(e) => set(i, { model: e.target.value })}
                />
                {m.role !== "planner" &&
                  (m.role !== "reviewer" || count("reviewer") > 1) && (
                    <button
                      type="button"
                      className="ag-x"
                      aria-label={`Remove this ${ROLE[m.role].name}`}
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          members: d.members.filter((_, j) => j !== i),
                        }))
                      }
                    >
                      <X size={13} />
                    </button>
                  )}
              </div>
            </div>
          );
        })}
        {want.map((id) => (
          <datalist key={id} id={`ag-models-${id}`}>
            {(models[id] ?? []).map((x) => (
              <option key={x.id} value={x.id} />
            ))}
          </datalist>
        ))}
        <div className="rw-row ag-add-row">
          {ROLES.filter((r) => r !== "planner").map((r) => (
            <button
              key={r}
              type="button"
              className="rw-btn"
              disabled={draft.members.length >= 8}
              onClick={() => add(r)}
            >
              <Plus size={14} /> {ROLE[r].name}
            </button>
          ))}
        </div>
      </Group>
      <Group title="How they work together">
        <SwitchRow
          title="Double check"
          note="Two workers do each step on their own; the reviewer compares them and keeps the better one. Slower, catches more."
          on={draft.double_check}
          testId="agents-double"
          onChange={(on) => setDraft((d) => ({ ...d, double_check: on }))}
        />
        <Row
          title="Steps at the same time"
          note="Steps that do not depend on each other run together."
        >
          <Stepper
            label="Steps at the same time"
            value={draft.parallel}
            min={1}
            max={4}
            onChange={(parallel) => setDraft((d) => ({ ...d, parallel }))}
          />
        </Row>
      </Group>
      {error && (
        <p role="alert" className="ag-alert">
          {error}
        </p>
      )}
      <div className="ag-save">
        {note && <small>{note}</small>}
        <GlassButton
          variant="primary"
          testId="agents-team-save"
          loading={busy}
          disabled={busy}
          onClick={save}
        >
          Save team
        </GlassButton>
      </div>
    </div>
  );
}

// ───────────────────────────── APIs ─────────────────────────────

function ApisTab({
  presets,
  providers,
  reload,
}: {
  presets: Preset[];
  providers: Provider[];
  reload: () => Promise<void>;
}) {
  const [adding, setAdding] = useState<Preset | null>(null);
  const [form, setForm] = useState({ name: "", base_url: "" });
  // Secrets stay in the field only: never in state, never as an attribute of the page.
  const [hasKey, setHasKey] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<Provider | null>(null);
  const [remove, setRemove] = useState<Provider | null>(null);
  const start = (p: Preset) => {
    setAdding(p);
    setForm({ name: p.id === "custom" ? "" : p.name, base_url: p.base_url });
    setHasKey(false);
    setError("");
  };
  const save = async () => {
    if (!adding) return;
    setBusy(true);
    setError("");
    try {
      const p = await nexusRpc<Provider>("agents_provider_save", {
        preset: adding.id,
        name: form.name,
        base_url: form.base_url,
        key: keyRef.current?.value ?? "",
      });
      // A key is only kept when the service answers with its models.
      try {
        await nexusRpc<Model[]>("agents_models", { id: p.id });
      } catch (e) {
        await nexusRpc("agents_provider_delete", { id: p.id });
        throw e;
      }
      setAdding(null);
      if (keyRef.current) keyRef.current.value = "";
      setForm({ name: "", base_url: "" });
      await reload();
      setCatalog(p);
      island.alert({ kind: "agents", title: `${p.name} connected` });
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ag-pane">
      {providers.length > 0 && (
        <Group title="Your services" testId="agents-providers">
          {providers.map((p) => (
            <Row
              key={p.id}
              title={p.name}
              note={`${p.base_url.replace(/^https?:\/\//, "")} · ${p.has_key ? "Key saved in the keyring" : "No key"}`}
              icon={
                <i className="ag-logo" data-p={p.preset}>
                  {p.name.slice(0, 1)}
                </i>
              }
            >
              <button className="rw-btn" onClick={() => setCatalog(p)}>
                Models
              </button>
              <button
                className="ag-x"
                aria-label={`Remove ${p.name}`}
                onClick={() => setRemove(p)}
              >
                <Trash2 size={14} />
              </button>
            </Row>
          ))}
        </Group>
      )}
      <Group
        title="Add a service"
        note="Any service that speaks the OpenAI API works. Keys stay in this computer's protected keyring and are only sent to that service."
      >
        <div className="ag-presets" data-testid="agents-presets">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className="ag-preset"
              data-p={p.id}
              onClick={() => start(p)}
            >
              <i className="ag-logo" data-p={p.id}>
                {p.name.slice(0, 1)}
              </i>
              <strong>{p.name}</strong>
              <small>
                {p.id === "ollama"
                  ? "On this computer, no key"
                  : p.id === "custom"
                    ? "Any OpenAI-compatible address"
                    : p.base_url.replace(/^https:\/\//, "").split("/")[0]}
              </small>
            </button>
          ))}
        </div>
      </Group>
      <GlassModal
        open={!!adding}
        title={adding ? `Connect ${adding.name}` : ""}
        onClose={() => setAdding(null)}
        maxWidth="max-w-md"
        testId="agents-add"
      >
        {adding && (
          <form
            className="ag-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label>
              Name
              <input
                className="ag-input"
                value={form.name}
                maxLength={40}
                placeholder={adding.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Address
              <input
                className="ag-input"
                value={form.base_url}
                placeholder="https://…/v1"
                onChange={(e) => setForm({ ...form, base_url: e.target.value })}
              />
            </label>
            {adding.id !== "ollama" && (
              <label>
                API key
                <input
                  className="ag-input"
                  type="password"
                  autoComplete="off"
                  data-testid="agents-key"
                  ref={keyRef}
                  placeholder={adding.needs_key ? "Paste the key" : "Optional"}
                  onChange={(e) => setHasKey(!!e.target.value.trim())}
                />
              </label>
            )}
            {adding.keys_at && (
              <button
                type="button"
                className="ag-link"
                onClick={() => openExternalUrl(adding.keys_at)}
              >
                <KeyRound size={14} /> Get a key from {adding.name}{" "}
                <ExternalLink size={12} />
              </button>
            )}
            {error && (
              <p role="alert" className="ag-alert">
                {error}
              </p>
            )}
            <GlassButton
              type="submit"
              variant="primary"
              testId="agents-add-save"
              loading={busy}
              disabled={
                busy || (adding.needs_key && !hasKey) || !form.base_url.trim()
              }
            >
              Connect
            </GlassButton>
          </form>
        )}
      </GlassModal>
      <ModelCatalog provider={catalog} close={() => setCatalog(null)} />
      <ConfirmDialog
        open={!!remove}
        title={`Remove ${remove?.name ?? ""}?`}
        message="Its key is deleted from the keyring. Agents that use it need another service."
        confirmLabel="Remove"
        onCancel={() => setRemove(null)}
        onConfirm={() => {
          const p = remove;
          setRemove(null);
          if (p)
            void nexusRpc("agents_provider_delete", { id: p.id })
              .then(reload)
              .catch((e) => setError(say(e)));
        }}
      />
    </div>
  );
}

function ModelCatalog({
  provider,
  close,
}: {
  provider: Provider | null;
  close: () => void;
}) {
  const [list, setList] = useState<Model[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [pins, setPins] = useState<{ provider: string; model: string }[]>([]);
  useEffect(() => {
    nexusRpc<{ provider: string; model: string }[]>("agents_chat_models")
      .then((l) =>
        setPins(l.map(({ provider, model }) => ({ provider, model }))),
      )
      .catch(() => {});
  }, []);
  const pinned = (model: string) =>
    pins.some((p) => p.provider === provider?.id && p.model === model);
  const togglePin = async (model: string) => {
    if (!provider) return;
    const next = pinned(model)
      ? pins.filter((p) => !(p.provider === provider.id && p.model === model))
      : [...pins, { provider: provider.id, model }];
    try {
      const saved = await nexusRpc<{ provider: string; model: string }[]>(
        "agents_chat_models_set",
        { models: next },
      );
      setPins(saved.map(({ provider, model }) => ({ provider, model })));
      window.dispatchEvent(new Event("nexus-chat-models"));
    } catch (e) {
      setError(say(e));
    }
  };
  useEffect(() => {
    setList(null);
    setError("");
    setQ("");
    if (provider)
      nexusRpc<Model[]>("agents_models", { id: provider.id })
        .then(setList)
        .catch((e) => setError(say(e)));
  }, [provider]);
  const shown = (list ?? [])
    .filter((m) => m.id.toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 300);
  return (
    <GlassModal
      open={!!provider}
      title={provider ? `${provider.name} models` : ""}
      subtitle={list ? `${list.length} available` : undefined}
      onClose={close}
      testId="agents-catalog"
    >
      <div className="ag-catalog">
        <input
          className="ag-input"
          type="search"
          placeholder="Search models"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search models"
        />
        {error && (
          <p role="alert" className="ag-alert">
            {error}
          </p>
        )}
        {!list && !error && (
          <p className="ag-hint">Asking {provider?.name} for its models…</p>
        )}
        <div className="ag-models">
          {shown.map((m) => (
            <article key={m.id} className="ag-model">
              <small>{m.owner}</small>
              <strong>{shortModel(m.id)}</strong>
              <code>{m.id}</code>
              {m.context ? <em>{tokens(m.context)} context</em> : null}
              <button
                type="button"
                className="ag-pin"
                aria-pressed={pinned(m.id)}
                data-testid="agents-pin"
                onClick={() => void togglePin(m.id)}
              >
                <Star size={12} />{" "}
                {pinned(m.id) ? "In Chat and the team" : "Use in Chat"}
              </button>
            </article>
          ))}
        </div>
        {list && !shown.length && <p className="ag-hint">No model matches.</p>}
      </div>
    </GlassModal>
  );
}

// ───────────────────────────── GitHub ─────────────────────────────

function GitHubTab({
  gh,
  setGh,
  useRepo,
}: {
  gh: GhStatus | null;
  setGh: (s: GhStatus) => void;
  useRepo: (r: string) => void;
}) {
  const [tokenLen, setTokenLen] = useState(0);
  const tokenRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Repo | null>(null);
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (gh?.connected)
      nexusRpc<Repo[]>("github_repos")
        .then(setRepos)
        .catch((e) => setError(say(e)));
  }, [gh?.connected]);
  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      setGh(
        await nexusRpc<GhStatus>("github_connect", {
          token: tokenRef.current?.value ?? "",
        }),
      );
      if (tokenRef.current) tokenRef.current.value = "";
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  if (!gh)
    return (
      <div className="ag-pane">
        <p className="ag-hint">Checking GitHub…</p>
      </div>
    );
  if (!gh.connected) {
    return (
      <div className="ag-pane">
        <Group
          title="Connect GitHub"
          testId="agents-gh-connect"
          note="Use a fine-grained token limited to the repositories you choose. Read access is enough to work with code; Contents, Issues and Pull requests write access let NEXUS open issues and draft pull requests — only after you approve each one."
        >
          <form
            className="ag-form ag-gh-form"
            onSubmit={(e) => {
              e.preventDefault();
              void connect();
            }}
          >
            <label>
              Token
              <input
                className="ag-input"
                type="password"
                autoComplete="off"
                data-testid="agents-gh-token"
                ref={tokenRef}
                placeholder="github_pat_…"
                onChange={(e) => setTokenLen(e.target.value.trim().length)}
              />
            </label>
            <button
              type="button"
              className="ag-link"
              onClick={() =>
                openExternalUrl(
                  "https://github.com/settings/personal-access-tokens/new",
                )
              }
            >
              <KeyRound size={14} /> Create a token on GitHub{" "}
              <ExternalLink size={12} />
            </button>
            {error && (
              <p role="alert" className="ag-alert">
                {error}
              </p>
            )}
            <GlassButton
              type="submit"
              variant="primary"
              testId="agents-gh-save"
              loading={busy}
              disabled={busy || tokenLen < 20}
            >
              Connect
            </GlassButton>
          </form>
        </Group>
      </div>
    );
  }
  const shown = (repos ?? []).filter((r) =>
    r.full_name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <div className="ag-gh">
      <div className="ag-gh-list">
        <Group title="Account">
          <Row
            title={gh.name || gh.login}
            note={`@${gh.login}`}
            icon={
              gh.avatar ? (
                <img className="ag-me" src={gh.avatar} alt="" />
              ) : undefined
            }
          >
            <button className="rw-btn" onClick={() => setOut(true)}>
              Disconnect
            </button>
          </Row>
        </Group>
        <input
          className="ag-input"
          type="search"
          placeholder="Search repositories"
          aria-label="Search repositories"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <ul className="ag-repos" data-testid="agents-gh-repos">
          {!repos && !error && (
            <li className="ag-none">Loading repositories…</li>
          )}
          {shown.map((r) => (
            <li
              key={r.full_name}
              data-on={sel?.full_name === r.full_name || undefined}
            >
              <button type="button" onClick={() => setSel(r)}>
                <strong>{r.full_name.split("/")[1]}</strong>
                <small>
                  {r.private && <Lock size={11} aria-label="Private" />}{" "}
                  {r.full_name.split("/")[0]}
                  {r.language ? ` · ${r.language}` : ""}
                  {r.pushed_at
                    ? ` · ${new Date(r.pushed_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`
                    : ""}
                </small>
              </button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="ag-alert">
            {error}
          </p>
        )}
      </div>
      <div className="ag-gh-detail">
        {sel ? (
          <RepoDetail key={sel.full_name} repo={sel} useRepo={useRepo} />
        ) : (
          <p className="ag-hint ag-empty">
            <Users size={18} /> Choose a repository to see its branches, files
            and issues, or to give it to the team.
          </p>
        )}
      </div>
      <ConfirmDialog
        open={out}
        title="Disconnect GitHub?"
        message="The token is deleted from the keyring. Nothing changes on GitHub."
        confirmLabel="Disconnect"
        onCancel={() => setOut(false)}
        onConfirm={() => {
          setOut(false);
          void nexusRpc<GhStatus>("github_disconnect")
            .then(setGh)
            .catch((e) => setError(say(e)));
        }}
      />
    </div>
  );
}

function RepoDetail({
  repo,
  useRepo,
}: {
  repo: Repo;
  useRepo: (r: string) => void;
}) {
  const [branches, setBranches] = useState<string[]>([]);
  const [branch, setBranch] = useState(repo.default_branch);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [files, setFiles] = useState<{ path: string; size: number }[] | null>(
    null,
  );
  const [find, setFind] = useState("");
  const [file, setFile] = useState<{ path: string; content: string } | null>(
    null,
  );
  const [sheet, setSheet] = useState(false);
  const [issue, setIssue] = useState({ title: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    nexusRpc<string[]>("github_branches", { repo: repo.full_name })
      .then(setBranches)
      .catch(() => {});
    nexusRpc<Issue[]>("github_issues", { repo: repo.full_name })
      .then(setIssues)
      .catch(() => setIssues([]));
  }, [repo.full_name]);
  useEffect(() => {
    setFiles(null);
    nexusRpc<{ path: string; size: number }[]>("github_tree", {
      repo: repo.full_name,
      branch,
    })
      .then(setFiles)
      .catch((e) => setError(say(e)));
  }, [repo.full_name, branch]);
  const shown = (files ?? [])
    .filter((f) => f.path.toLowerCase().includes(find.trim().toLowerCase()))
    .slice(0, 200);
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      await nexusRpc<{ url: string }>("github_issue_create", {
        repo: repo.full_name,
        title: issue.title,
        body: issue.body,
        confirmed: true,
      });
      setSheet(false);
      setIssue({ title: "", body: "" });
      island.alert({ kind: "agents", title: "Issue created" });
      setIssues(
        await nexusRpc<Issue[]>("github_issues", { repo: repo.full_name }),
      );
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ag-repo" data-testid="agents-gh-repo">
      <header className="ag-repo-head">
        <div>
          <h3>{repo.full_name}</h3>
          {repo.description && <p>{repo.description}</p>}
        </div>
        <GlassButton
          variant="primary"
          testId="agents-gh-use"
          onClick={() => useRepo(repo.full_name)}
        >
          Give to the team
        </GlassButton>
      </header>
      <Group
        title="Files"
        end={
          <Pick
            aria-label="Branch"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
          >
            {(branches.length ? branches : [branch]).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Pick>
        }
      >
        <div className="ag-tree">
          <input
            className="ag-input"
            type="search"
            placeholder={
              files ? `Search ${files.length} files` : "Loading files…"
            }
            aria-label="Search files"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          <ul>
            {shown.map((f) => (
              <li key={f.path}>
                <button
                  type="button"
                  onClick={() =>
                    nexusRpc<{ content: string }>("github_file", {
                      repo: repo.full_name,
                      path: f.path,
                      branch,
                    })
                      .then((r) =>
                        setFile({ path: f.path, content: r.content }),
                      )
                      .catch((e) => setError(say(e)))
                  }
                >
                  <FileCode2 size={13} /> {f.path}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Group>
      <Group
        title="Open issues"
        end={
          repo.can_push ? (
            <button
              className="rw-btn"
              data-testid="agents-gh-new-issue"
              onClick={() => setSheet(true)}
            >
              <Plus size={14} /> New issue
            </button>
          ) : undefined
        }
      >
        {!issues && <Row title="Loading…" />}
        {issues?.length === 0 && <Row title="No open issues" />}
        {issues?.map((i) => (
          <Row
            key={i.number}
            title={i.title}
            note={`#${i.number}${i.labels?.length ? ` · ${i.labels.join(", ")}` : ""}`}
          >
            <button
              className="ag-x"
              aria-label={`Open issue ${i.number}`}
              onClick={() => openExternalUrl(i.url)}
            >
              <ExternalLink size={14} />
            </button>
          </Row>
        ))}
      </Group>
      {error && (
        <p role="alert" className="ag-alert">
          {error}
        </p>
      )}
      <GlassModal
        open={!!file}
        title={file?.path ?? ""}
        subtitle={branch}
        onClose={() => setFile(null)}
        unsaved={false}
      >
        <pre className="ag-code">
          <code>{file?.content}</code>
        </pre>
      </GlassModal>
      <GlassModal
        open={sheet}
        title="New issue"
        subtitle={repo.full_name}
        onClose={() => setSheet(false)}
        maxWidth="max-w-lg"
      >
        <form
          className="ag-form"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label>
            Title
            <input
              className="ag-input"
              data-testid="agents-issue-title"
              value={issue.title}
              maxLength={240}
              onChange={(e) => setIssue({ ...issue, title: e.target.value })}
            />
          </label>
          <label>
            Description
            <textarea
              className="ag-input"
              rows={7}
              value={issue.body}
              onChange={(e) => setIssue({ ...issue, body: e.target.value })}
            />
          </label>
          <small>The issue is created on GitHub when you press Create.</small>
          <GlassButton
            type="submit"
            variant="primary"
            testId="agents-issue-create"
            loading={busy}
            disabled={busy || !issue.title.trim()}
          >
            Create
          </GlassButton>
        </form>
      </GlassModal>
    </div>
  );
}
