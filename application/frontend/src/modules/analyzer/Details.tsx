/** PC Analyzer, Details: everything the system says about each part. */
import React, { useMemo, useState } from 'react';
import { Check, CircuitBoard, Copy, Cpu, Globe, HardDrive, MemoryStick, Monitor, SquareActivity } from 'lucide-react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { copyTextToClipboard, formatBytes, formatSpeed } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';

import { gigahertz, longFor, partDate, tidyMaker, tidyModel } from '../../utils/hardware';
import type { Notify } from '../files/JobList';

interface Row {
  name: string;
  value: string;
  /** Shown here, but left out of what is copied for others. */
  own?: boolean;
}
interface Group {
  id: string;
  title: string;
  icon: React.FC<{ className?: string }>;
  rows: Row[];
}

const real = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t && !/to be filled|default string|^system (manufacturer|product name|version)$|^unknown$|^n\/a$|not specified|^0+$/i.test(t) ? t : null;
};
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ') || null;
const cache = (kb: number) => (kb < 1024 ? `${kb} KB` : `${+(kb / 1024).toFixed(1)} MB`);

/** Only what the system knows. A gap is left out instead of being filled with a word. */
function groupsOf(s: FullSystemSnapshot): Group[] {
  const { cpu: c, memory: m, gpu: g, motherboard: b, specs: o } = s;
  const rows = (list: [string, string | null | undefined, boolean?][]): Row[] => list.filter(([, v]) => v).map(([name, v, own]) => ({ name, value: String(v), own }));
  const levels = [
    ['L1', c.l1_cache_kb],
    ['L2', c.l2_cache_kb],
    ['L3', c.l3_cache_kb],
  ] as const;
  const cards = g.adapters?.length ? g.adapters : g.model ? [{ ...g, model: g.model, index: 0 }] : [];
  return [
    {
      id: 'processor',
      title: 'Processor',
      icon: Cpu,
      rows: rows([
        ['Model', tidyModel(c.model)],
        ['Cores', c.physical_cores && c.physical_cores !== c.logical_cores ? `${c.physical_cores} cores, ${c.logical_cores} threads` : `${c.logical_cores}`],
        ['Base speed', c.base_frequency_mhz ? gigahertz(c.base_frequency_mhz) : null],
        ['Highest speed', c.max_frequency_mhz ? gigahertz(c.max_frequency_mhz) : null],
        ['Cache', levels.flatMap(([l, kb]) => (kb ? [`${l} ${cache(kb)}`] : [])).join(', ')],
        ['Extras', c.instruction_sets?.join(', ')],
      ]),
    },
    {
      id: 'graphics',
      title: cards.length > 1 ? 'Graphics cards' : 'Graphics',
      icon: Monitor,
      rows: cards.flatMap((a) =>
        rows([
          [cards.length > 1 ? `Card ${a.index + 1}` : 'Model', tidyModel(a.model)],
          ['Own memory', a.vram_total_mb ? formatBytes(a.vram_total_mb * 1048576, 0) : null],
          ['Driver', join(a.driver_version, partDate(a.driver_date) ? `from ${partDate(a.driver_date)}` : null)],
        ])
      ),
    },
    {
      id: 'memory',
      title: 'Memory',
      icon: MemoryStick,
      rows: rows([
        ['Size', formatBytes(m.total_bytes, 1)],
        ['Kind', join(m.memory_type, m.speed_mts ? `at ${m.speed_mts} MT/s` : null)],
        ['Places used', m.slots_populated],
        ...(m.modules ?? []).map((x): [string, string | null] => [x.slot, join(formatBytes(x.bytes, 0), real(x.maker))]),
        ['Page file', m.swap_total_bytes > 0 ? formatBytes(m.swap_total_bytes, 1) : null],
      ]),
    },
    {
      id: 'drives',
      title: s.drives.length === 1 ? 'Drive' : 'Drives',
      icon: HardDrive,
      rows: s.drives.map((d) => ({
        name: d.mount_point.replace(/\\$/, '') || d.mount_point,
        value: [d.name !== d.mount_point ? d.name : null, formatBytes(d.total_bytes), d.media_type, d.file_system].filter(Boolean).join(', '),
      })),
    },
    {
      id: 'board',
      title: 'Computer and board',
      icon: CircuitBoard,
      rows: rows([
        ['Computer', join(tidyMaker(real(b?.system_vendor)), real(b?.system_product))],
        ['Kind', real(b?.chassis_type)],
        ['Motherboard', join(tidyMaker(real(b?.board_vendor)), real(b?.board_model))],
        ['Firmware', join(real(b?.firmware_mode), real(b?.bios_version))],
        ['Firmware date', partDate(b?.bios_release_date)],
        ['Secure Boot', b?.secure_boot ? (b.secure_boot === 'Enabled' ? 'on' : b.secure_boot === 'Disabled' ? 'off' : b.secure_boot) : null],
        ['Battery', s.battery.available && s.battery.charge_pct !== null ? `${Math.round(s.battery.charge_pct)}%${s.battery.status ? `, ${s.battery.status.toLowerCase()}` : ''}` : null],
        ['Battery health', s.battery.health_pct ? `holds ${Math.round(s.battery.health_pct)}% of what it held when new` : null],
      ]),
    },
    {
      id: 'system',
      title: 'System',
      icon: SquareActivity,
      rows: rows([
        ['Version', o.long_os_version],
        ['Name', o.hostname, true],
        ['On for', longFor(o.uptime_secs)],
        ['Running', o.process_count ? `${o.process_count} processes` : null],
        ['Built for', o.arch === 'x86_64' ? '64 bit (x64)' : o.arch],
      ]),
    },
    ...s.networks
      .filter((n) => n.oper_state === 'Up')
      .map((n, i) => ({
        id: `net-${i}`,
        title: n.name,
        icon: Globe,
        rows: rows([
          ['Kind', n.interface_type],
          ['Card', n.model],
          ['Connected at', n.link_speed_mbps ? (n.link_speed_mbps >= 1000 ? `${n.link_speed_mbps / 1000} Gbit/s` : `${n.link_speed_mbps} Mbit/s`) : null],
          ['Right now', `${formatSpeed(n.rx_bytes_per_sec)} in, ${formatSpeed(n.tx_bytes_per_sec)} out`],
          ['Since the start', `${formatBytes(n.total_rx_bytes)} in, ${formatBytes(n.total_tx_bytes)} out`],
          ['Address', n.ip_addresses?.filter((a) => !a.toLowerCase().startsWith('fe80')).slice(0, 2).join(', '), true],
          ['Hardware address', n.mac_address, true],
        ]),
      })),
  ].filter((g) => g.rows.length);
}

export const Details: React.FC<{ s: FullSystemSnapshot; notify: Notify }> = ({ s, notify }) => {
  const groups = useMemo(() => groupsOf(s), [s]);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const text = groups
      .filter((g) => !g.id.startsWith('net'))
      .map((g) => `${g.title}\n${g.rows.filter((r) => !r.own).map((r) => `  ${r.name}: ${r.value}`).join('\n')}`)
      .join('\n\n');
    if (!(await copyTextToClipboard(text))) {
      notify('The clipboard did not accept it.', 'error');
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };
  const noHeat = s.cpu.temperature_celsius === null && s.specs.os_name === 'Windows';
  return (
    <div className="pc-details" data-testid="analyzer-details">
      <div className="pc-bar">
        <p>Everything the computer says about itself. The copy leaves out its name and its addresses.</p>
        <GlassButton variant="secondary" size="sm" onClick={() => void copy()} testId="analyzer-copy-details" icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}>
          {copied ? 'Copied' : 'Copy all'}
        </GlassButton>
      </div>
      <div className="pc-groups">
        {groups.map((g) => (
          <section key={g.id} className="nx-card pc-group" data-testid={`analyzer-group-${g.id}`}>
            <h3>
              <g.icon className="w-[18px] h-[18px]" />
              {g.title}
            </h3>
            <dl>
              {g.rows.map((r, i) => (
                <div key={`${r.name}${i}`}>
                  <dt>{r.name}</dt>
                  <dd>{r.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {noHeat && <p className="pc-quiet">Windows gives no program the temperature of the processor without a driver of its own, so NEXUS shows none.</p>}
    </div>
  );
};
