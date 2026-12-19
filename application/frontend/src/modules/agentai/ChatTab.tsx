/** Agent AI › Chat: talk with the models of your AI services. An answer can go on to the
 *  Agent (to build it) or to Nexus Workflow (for the team) in one tap. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Copy, Hammer, Plus, Square, Users, X } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { Pick, Row } from '../../components/Rows';
import { ChatModel, Md, loadList, newId, notify, saveList, say, shortModel, when } from './shared';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  error?: boolean;
}
interface Chat {
  id: string;
  title: string;
  model: string;
  at: number;
  messages: Message[];
}
const KEY = 'nexus.agentai.chats';

/** What the person sees: the model's own reasoning between <think> tags stays hidden,
 *  also while it is still being written. */
export function visible(text: string): string {
  let out = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const open = out.indexOf('<think>');
  if (open >= 0) out = out.slice(0, open);
  return out.replace(/^\s+/, '');
}

export function ChatTab({
  goApis,
  toAgent,
  toWorkflow,
}: {
  goApis: () => void;
  toAgent: (text: string) => void;
  toWorkflow: (text: string) => void;
}) {
  const [models, setModels] = useState<ChatModel[] | null>(null);
  const [chats, setChats] = useState<Chat[]>(() => loadList<Chat>(KEY));
  const [openId, setOpenId] = useState<string | null>(null);
  const [model, setModel] = useState(() => {
    try {
      return localStorage.getItem('nexus.agentai.model') || '';
    } catch {
      return '';
    }
  });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The answer being written: shown word by word, at most every 40 ms.
  const [live, setLive] = useState<{ text: string; thinking: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const ask = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const load = () =>
      nexusRpc<ChatModel[]>('agents_chat_models')
        .then(setModels)
        .catch(() => setModels([]));
    load();
    window.addEventListener('nexus-chat-models', load);
    return () => window.removeEventListener('nexus-chat-models', load);
  }, []);

  const chat = chats.find((c) => c.id === openId) ?? null;
  const chosen = useMemo(() => {
    if (!models?.length) return null;
    return models.find((m) => m.id === (chat?.model || model)) ?? models[0];
  }, [models, chat?.model, model]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [chat?.messages.length, busy, live?.text.length]);
  useEffect(() => () => abort.current?.abort(), []);

  const store = (next: Chat[]) => setChats(saveList(KEY, next.slice(0, 30)));
  const pickModel = (id: string) => {
    setModel(id);
    try {
      localStorage.setItem('nexus.agentai.model', id);
    } catch {
      /* this window only */
    }
    if (chat) store(chats.map((c) => (c.id === chat.id ? { ...c, model: id } : c)));
  };

  const send = async () => {
    const q = text.trim();
    if (!q || !chosen || busy) return;
    setError('');
    const base: Chat = chat ?? { id: newId(), title: q.slice(0, 80), model: chosen.id, at: Date.now(), messages: [] };
    const asked: Chat = { ...base, model: chosen.id, at: Date.now(), messages: [...base.messages, { role: 'user', content: q }] };
    let list = [asked, ...chats.filter((c) => c.id !== asked.id)];
    store(list);
    setOpenId(asked.id);
    setText('');
    setBusy(true);
    const mine = ++ask.current;
    const ctrl = new AbortController();
    abort.current = ctrl;
    let got = '';
    let shown = 0;
    let timer = 0;
    const paint = () => {
      timer = 0;
      if (mine !== ask.current) return;
      shown = got.length;
      setLive({ text: visible(got), thinking: !visible(got).trim() });
    };
    const finish = (answer: string, model: string) => {
      if (mine !== ask.current) return;
      const answered = { ...asked, messages: [...asked.messages, { role: 'assistant' as const, content: answer, model }] };
      list = [answered, ...list.filter((c) => c.id !== answered.id)];
      store(list);
    };
    setLive({ text: '', thinking: true });
    try {
      const resp = await fetch('./api/agents/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: chosen.id, messages: asked.messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content })) }),
        signal: ctrl.signal,
      });
      if (resp.status === 404) {
        // An older engine: the whole answer at once.
        const r = await nexusRpc<{ text: string; model: string; provider_name: string }>('agents_chat_send', {
          model: chosen.id,
          messages: asked.messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content })),
        });
        finish(r.text, `${shortModel(r.model)} · ${r.provider_name}`);
        return;
      }
      if (!resp.ok || !resp.body) {
        const e = await resp.json().catch(() => null);
        throw new Error(e?.error?.message || `The answer did not start (HTTP ${resp.status}).`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let label = `${shortModel(chosen.model)} · ${chosen.provider_name}`;
      let ended = false;
      while (!ended) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const raw = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!raw) continue;
          let ev: { type: string; text?: string; message?: string; model?: string; provider_name?: string; cut?: boolean };
          try {
            ev = JSON.parse(raw);
          } catch {
            continue;
          }
          if (ev.type === 'start' && ev.model) label = `${shortModel(ev.model)} · ${ev.provider_name}`;
          else if (ev.type === 'delta' && ev.text) {
            got += ev.text;
            if (!timer && got.length !== shown) timer = window.setTimeout(paint, 40);
          } else if (ev.type === 'error') {
            if (visible(got).trim()) finish(visible(got).trim() + '\n\n_(stopped: ' + (ev.message || 'an error') + ')_', label);
            throw new Error(ev.message || 'The answer stopped.');
          } else if (ev.type === 'done') {
            ended = true;
            const answer = visible(got).trim() + (ev.cut ? '\n\n_(the model reached its length limit)_' : '');
            if (!answer.trim()) throw new Error('The model sent an empty answer.');
            finish(answer, label);
          }
        }
      }
      if (!ended && mine === ask.current) {
        if (visible(got).trim()) finish(visible(got).trim(), label);
        else throw new Error('The answer stopped before it started.');
      }
    } catch (e) {
      if (mine !== ask.current || ctrl.signal.aborted) return;
      setError(say(e));
    } finally {
      clearTimeout(timer);
      if (mine === ask.current) {
        setBusy(false);
        setLive(null);
        abort.current = null;
      }
    }
  };
  // Stop keeps what was already written.
  const stop = () => {
    const ctrl = abort.current;
    const sofar = live?.text.trim();
    ask.current++;
    ctrl?.abort();
    abort.current = null;
    setBusy(false);
    setLive(null);
    if (sofar && chat) {
      const id = chat.id;
      setChats((cur) => {
        const next = cur.map((c) => (c.id === id ? { ...c, messages: [...c.messages, { role: 'assistant' as const, content: `${sofar}\n\n_(stopped)_`, model: chosen ? `${shortModel(chosen.model)} · ${chosen.provider_name}` : undefined }] } : c));
        return saveList(KEY, next.slice(0, 30));
      });
    }
  };

  return (
    <div className="ag-run">
      <aside className="ag-history" aria-label="Chats">
        <button
          type="button"
          className="ag-new"
          data-on={!chat || undefined}
          onClick={() => {
            setOpenId(null);
            setError('');
            box.current?.focus();
          }}
        >
          <Plus size={15} /> New chat
        </button>
        <ul data-testid="agentai-chats">
          {chats.map((c) => (
            <li key={c.id} data-on={c.id === openId || undefined}>
              <button type="button" onClick={() => setOpenId(c.id)}>
                <span>
                  <strong>{c.title}</strong>
                  <small>
                    {shortModel(models?.find((m) => m.id === c.model)?.model ?? c.model.split(':').slice(2).join(':'))} · {when(c.at)}
                  </small>
                </span>
              </button>
              <button
                type="button"
                className="ag-x"
                aria-label={`Delete ${c.title}`}
                onClick={() => {
                  store(chats.filter((x) => x.id !== c.id));
                  if (openId === c.id) setOpenId(null);
                }}
              >
                <X size={13} />
              </button>
            </li>
          ))}
          {!chats.length && <li className="ag-none">Your chats appear here.</li>}
        </ul>
      </aside>

      <section className="ag-stage aa-chat" data-testid="agentai-chat">
        {models && !models.length ? (
          <div className="ag-compose">
            <h3>Chat with your models</h3>
            <p>Add an AI service in APIs, open its models and press “Use in Chat” on the ones you want here.</p>
            <Row title="Choose your chat models" note="NVIDIA, OpenRouter, Groq, Gemini, OpenAI, Ollama and more.">
              <button type="button" className="rw-btn" onClick={goApis}>
                Open APIs
              </button>
            </Row>
          </div>
        ) : (
          <>
            <div className="aa-thread" aria-live="polite">
              {!chat?.messages.length && (
                <div className="aa-hello">
                  <h3>What do you want to talk about?</h3>
                  <p>Answers come from {chosen ? `${shortModel(chosen.model)} on ${chosen.provider_name}` : 'your model'}. NEXUS AI keeps using only the model on this computer.</p>
                </div>
              )}
              {chat?.messages.map((m, i) => (
                <div key={i} className="aa-msg" data-role={m.role} data-testid={m.role === 'assistant' ? 'agentai-answer' : 'agentai-question'}>
                  {m.role === 'assistant' ? (
                    <>
                      <Md content={m.content} />
                      <div className="aa-msg-bar">
                        {m.model && <small>{m.model}</small>}
                        <button
                          type="button"
                          className="nx-icon-btn"
                          aria-label="Copy"
                          title="Copy"
                          onClick={() => {
                            navigator.clipboard
                              .writeText(m.content)
                              .then(() => notify('Copied.', 'success'))
                              .catch(() => notify('The text was not copied.', 'error'));
                          }}
                        >
                          <Copy size={15} />
                        </button>
                        <button type="button" className="aa-chip" data-testid="agentai-to-agent" onClick={() => toAgent(chat.messages[i - 1]?.content ? `${chat.messages[i - 1].content}\n\n${m.content}` : m.content)}>
                          <Hammer size={14} /> Build it
                        </button>
                        <button type="button" className="aa-chip" onClick={() => toWorkflow(chat.messages[i - 1]?.content || m.content)}>
                          <Users size={14} /> Give to Workflow
                        </button>
                      </div>
                    </>
                  ) : (
                    <p>{m.content}</p>
                  )}
                </div>
              ))}
              {busy && live && !live.thinking && (
                <div className="aa-msg aa-live-msg" data-role="assistant" data-testid="agentai-writing">
                  <Md content={live.text} />
                  <span className="aa-caret" aria-hidden="true" />
                </div>
              )}
              {busy && (!live || live.thinking) && (
                <div className="aa-msg" data-role="assistant" data-testid="agentai-thinking">
                  <span className="aa-typing" aria-label="Writing">
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
              )}
              {error && (
                <p role="alert" className="ag-alert">
                  {error}
                </p>
              )}
              <div ref={end} />
            </div>
            <form
              className="aa-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <textarea
                ref={box}
                data-testid="agentai-input"
                aria-label="Message"
                value={text}
                rows={1}
                maxLength={20000}
                placeholder="Message"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <div className="aa-composer-bar">
                {models && models.length > 0 && (
                  <Pick testId="agentai-model" aria-label="Model" value={chosen?.id ?? ''} onChange={(e) => pickModel(e.target.value)}>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {shortModel(m.model)} · {m.provider_name}
                      </option>
                    ))}
                  </Pick>
                )}
                {busy ? (
                  <button type="button" className="aa-send" aria-label="Stop" title="Stop" onClick={stop}>
                    <Square size={14} />
                  </button>
                ) : (
                  <button type="submit" className="aa-send" data-testid="agentai-send" aria-label="Send" title="Send" disabled={!text.trim() || !chosen}>
                    <ArrowUp size={17} />
                  </button>
                )}
              </div>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
