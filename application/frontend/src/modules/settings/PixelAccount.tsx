/** Pixeldrain credentials belong in the host's sealed account vault. */
import { useEffect, useState } from 'react';
import { nexusRpc, openExternalUrl } from '../../api/client';
import { Group, Row } from '../../components/Rows';
import { GlassButton } from '../../components/GlassUI';
export function PixelAccount() {
  const [key, setKey] = useState(''),
    [has, setHas] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const status = () =>
    nexusRpc<{ has_key: boolean }>('transfers_status', { probe: false })
      .then((v) => setHas(v.has_key))
      .catch((e) => setError(String(e)));
  useEffect(() => {
    void status();
  }, []);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const value = key;
    setKey('');
    try {
      const r = await nexusRpc<{ has_key: boolean }>(
        has ? 'transfers_forget_key' : 'transfers_set_key',
        has ? {} : { key: value },
      );
      setHas(r.has_key);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update account.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group title="Pixeldrain">
      <Row
        title={has === null ? 'Checking account…' : has ? 'Connected' : 'Send larger files'}
        note="Your key stays on this computer."
      />
      {has !== null && (
        <form
          className="alias-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {!has && (
            <>
              <label>
                API key
                <input
                  data-testid="transfers-key"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <button type="button" className="rw-btn" onClick={() => openExternalUrl('https://pixeldrain.com/user/api_keys')}>
                Get a Pixeldrain key ↗
              </button>
            </>
          )}
          <GlassButton type="submit" disabled={busy || (!has && !key.trim())}>
            {has ? 'Disconnect' : 'Connect Pixeldrain'}
          </GlassButton>
        </form>
      )}
      {error && (
        <p role="alert">
          {error} {has === null && <button onClick={status}>Try again</button>}
        </p>
      )}
    </Group>
  );
}
