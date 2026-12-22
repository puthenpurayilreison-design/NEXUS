/** The TMDB key, also here: this is where people look for accounts. The sheet is the one of NX COUNT. */
import React, { useCallback, useEffect, useState } from 'react';
import { nexusRpc } from '../../api/client';
import { Group, Row } from '../../components/Rows';
import { GlassButton } from '../../components/GlassUI';
import { TmdbSheet } from '../count/FilmPicker';
import type { Notify } from '../files/JobList';

export const TmdbAccount: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [has, setHas] = useState<boolean | null>(null), [open, setOpen] = useState(false);
  const look = useCallback(() => void nexusRpc<{ movies: boolean }>('count_list').then((r) => setHas(Boolean(r.movies)), () => setHas(null)), []);
  useEffect(look, [look]);
  return (
    <Group title="TMDB, films for NX COUNT">
      <Row title={has ? 'Connected' : 'Posters, dates and directors'} note={has ? 'In NX COUNT, choose Movie and write a title.' : 'A free key of your own. It stays in the keyring of this computer.'}>
        <GlassButton size="sm" variant={has ? 'secondary' : 'primary'} disabled={has === null} onClick={() => setOpen(true)} testId="settings-tmdb">{has ? 'Change' : 'Add key'}</GlassButton>
      </Row>
      <TmdbSheet open={open} hasKey={Boolean(has)} notify={notify} onClose={() => setOpen(false)} onChanged={look} />
    </Group>
  );
};
