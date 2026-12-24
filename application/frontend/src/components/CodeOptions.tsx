/** What happens when a code arrives by mail or message. The same two switches stand in Temp Mail and in Temp Number. */
import React, { useState } from 'react';
import { nexusRpc } from '../api/client';
import type { AppSettings } from '../types/nexus';
import { askSystem, SYSTEM_SAYS, systemState } from '../utils/system';
import { Group, SwitchRow } from './Rows';

export const CodeOptions: React.FC<{ settings: AppSettings; onSettings: (s: AppSettings) => void; notify: (m: string, tone?: 'success' | 'error' | 'info') => void }> = ({ settings, onSettings, notify }) => {
  const [system, setSystem] = useState(systemState);
  const change = (part: Partial<AppSettings>) => void nexusRpc<AppSettings>('settings_change', part as Record<string, unknown>).then(onSettings, (e: unknown) => notify(e instanceof Error ? e.message : 'It could not be saved.', 'error'));
  return (
    <Group title="When a code arrives" note="NEXUS looks for it by itself for half an hour, also while you use other tools or another program.">
      <SwitchRow title="Copy it by itself" note={`Ready to paste where you need it. It leaves the clipboard after ${settings.clipboard_auto_clear_secs} seconds.`} on={settings.code_copy} onChange={(code_copy) => change({ code_copy })} testId="codes-copy" />
      <SwitchRow title="Also as a notification of the system" note={SYSTEM_SAYS[system]} on={settings.code_system && system === 'on'} off={system === 'none' || system === 'blocked'} testId="codes-system"
        onChange={(on) => void (async () => { if (on) { const s = await askSystem(); setSystem(s); if (s !== 'on') return notify('The system does not let NEXUS show notifications. Codes still appear inside NEXUS.', 'info'); } change({ code_system: on }); return undefined; })()} />
    </Group>
  );
};

