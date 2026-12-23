/** Settings, Phone: switch on the door for phones, show the QR to pair one, list and remove phones.
 *  The engine side is `nexus-core/src/phone.rs`; the door itself is in `nexus-host/src/main.rs`. */
import React, { useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { Group, Row, SwitchRow } from '../../components/Rows';
import { onPhone } from '../../utils/phone';
import { LANG } from '../../utils/lang';

interface PhoneStatus {
  on: boolean;
  address: string | null;
  problem: string | null;
  pair: { url: string; svg: string; seconds_left: number } | null;
  phones: { id: string; name: string; added: number; seen: number }[];
}

const when = (s: number) => {
  const d = new Date(s * 1000);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `today, ${d.toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleDateString(LANG);
};

export const PhonePanel: React.FC<{ on: boolean; onChange: (on: boolean) => void }> = ({ on, onChange }) => {
  const [st, setSt] = useState<PhoneStatus | null>(null);
  const [left, setLeft] = useState(0);

  // While the page is open: where the door is, and the phones that use it.
  useEffect(() => {
    if (onPhone) return undefined;
    let alive = true;
    let asked = false;
    const look = async () => {
      try {
        let s = await nexusRpc<PhoneStatus>('phone_status', {});
        if (s.on && s.address && !s.pair && !asked) {
          asked = true; // a code is made once when the door opens; then with the button
          s = await nexusRpc<PhoneStatus>('phone_new_code', {});
        }
        if (alive) { setSt(s); setLeft(s.pair?.seconds_left ?? 0); }
      } catch { /* the next look tries again */ }
    };
    void look();
    const t = window.setInterval(look, 1500);
    return () => { alive = false; window.clearInterval(t); };
  }, [on]);

  useEffect(() => {
    if (left <= 0) return undefined;
    const t = window.setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left]);

  const newCode = async () => setSt(await nexusRpc<PhoneStatus>('phone_new_code', {}));
  const forget = async (id: string) => setSt(await nexusRpc<PhoneStatus>('phone_forget', { id }));

  if (onPhone) {
    return (
      <Group title="This phone" note="Phones are paired and removed on the computer.">
        <Row title="Connected to NEXUS" note={`Through ${location.host}. Files you save stay on the computer.`} icon={<Smartphone size={18} />} />
      </Group>
    );
  }
  const code = st?.pair && left > 0 ? st.pair : null;
  return (
    <>
      <Group title="Use from your phone" note="The phone must be on the same Wi-Fi as this computer. Only phones paired here can get in, and the files stay on this computer.">
        <SwitchRow title="Let my phone use NEXUS" note="Off: NEXUS answers this computer only." on={on} onChange={onChange} testId="settings-phone-access" />
      </Group>
      {on && (
        <Group title="Pair a phone">
          {st?.problem ? (
            <Row title="It cannot open" note={st.problem} />
          ) : code ? (
            <div className="st-phone" data-testid="settings-phone-pair">
              <img src={`data:image/svg+xml;utf8,${encodeURIComponent(code.svg)}`} alt="Code to scan with the phone" width={196} height={196} />
              <ol>
                <li>Open the <b>Camera</b> on the iPhone and point it at the code.</li>
                <li>Tap the link that appears. Safari opens NEXUS.</li>
                <li>In Safari, Share, <b>Add to Home Screen</b>: NEXUS gets its icon and opens full screen.</li>
              </ol>
              <p>The code works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more. Windows may ask whether NEXUS can use private networks: allow it.</p>
              <button type="button" className="rw-btn" onClick={() => void newCode()} data-testid="settings-phone-new-code">New code</button>
            </div>
          ) : (
            <Row title={st?.address ? 'The code has expired' : 'Opening…'} note={st?.address ? 'A code works for ten minutes.' : undefined}>
              {st?.address && <button type="button" className="rw-btn" onClick={() => void newCode()}>New code</button>}
            </Row>
          )}
          {st?.address && <Row title="Address" note="Bookmarks keep working while the computer keeps this address."><code className="rw-code">{st.address}</code></Row>}
        </Group>
      )}
      {(st?.phones.length ?? 0) > 0 && (
        <Group title="Paired phones" note="Removing a phone shuts it out at once.">
          {st!.phones.map((p) => (
            <Row key={p.id} title={p.name} note={`Last used ${when(p.seen)}`} icon={<Smartphone size={18} />}>
              <button type="button" className="rw-btn" onClick={() => void forget(p.id)} data-testid={`settings-phone-forget-${p.id}`}>Remove</button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
};
