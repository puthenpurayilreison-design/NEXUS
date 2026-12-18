/** One saved YouTube chapter preference shared by the media card and Settings. */
import { useEffect, useState } from 'react';
import { nexusRpc } from '../../api/client';
import { Group, Row, SwitchRow } from '../../components/Rows';
import { SegmentedGlassBar } from '../../components/GlassUI';
const labels = {
  sponsor: 'Sponsor',
  intro: 'Intro',
  outro: 'Outro',
  selfpromo: 'Self-promotion',
  interaction: 'Interaction reminder',
};
type Mode = 'off' | 'mark' | 'remove';
type Choice = { mode: Mode; categories: string[] };
type Snapshot = { choice: Choice; ffmpeg: boolean };
export function SponsorOptions() {
  const [s, set] = useState<Snapshot | null>(null),
    [saving, setSaving] = useState(false),
    [error, fail] = useState('');
  const load = () =>
    nexusRpc<Snapshot>('media_sponsor_get')
      .then(set)
      .catch(() => fail('Could not read the chapter preference.'));
  useEffect(() => {
    void load();
  }, []);
  const save = async (c: Choice) => {
    if (saving) return;
    setSaving(true);
    fail('');
    try {
      set(await nexusRpc<Snapshot>('media_sponsor_set', c));
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Choice not saved.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Group
      title="Skip sponsors"
      testId="media-sponsor-mode"
      note={
        s?.ffmpeg === false
          ? 'Install FFmpeg to embed chapters or remove segments.'
          : 'YouTube video only. Audio downloads are unchanged.'
      }
    >
      {s ? (
        <>
          <Row title="YouTube video" stack>
            <SegmentedGlassBar<Mode>
              size="sm"
              ariaLabel="Skip sponsors"
              value={s.choice.mode}
              onChange={(mode) => save({ ...s.choice, mode })}
              options={(
                [
                  { id: 'off', label: 'Off' },
                  { id: 'mark', label: 'Mark as chapters' },
                  { id: 'remove', label: 'Remove' },
                ] as const
              ).map((o) => ({ ...o, testId: `media-sponsor-${o.id}`, disabled: saving || (o.id === 'remove' && !s.ffmpeg) }))}
            />
          </Row>
          {s.choice.mode === 'remove' &&
            Object.entries(labels).map(([id, label]) => {
              const on = s.choice.categories.includes(id);
              return (
                <SwitchRow
                  key={id}
                  title={label}
                  testId={`media-sponsor-${id}`}
                  on={on}
                  off={saving || (on && s.choice.categories.length === 1)}
                  onChange={(checked) =>
                    save({
                      ...s.choice,
                      categories: checked ? [...s.choice.categories, id] : s.choice.categories.filter((c) => c !== id),
                    })
                  }
                />
              );
            })}
        </>
      ) : (
        <Row title={error || 'Reading preference…'}>
          {error && (
            <button className="rw-btn" onClick={load}>
              Try again
            </button>
          )}
        </Row>
      )}
      {s && error && <p role="alert">{error}</p>}
    </Group>
  );
}
