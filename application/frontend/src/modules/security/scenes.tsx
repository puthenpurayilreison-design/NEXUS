/** The drawings of the empty table, one for each part. They move once, when the page opens. */
import React from 'react';

const Frame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="fw-scene sx-scene" aria-hidden="true"><svg viewBox="0 0 240 200" width="240" height="200">{children}</svg></div>
);
const Pin = <path d="M0 14C-9 4-12-1-12-6a12 12 0 0 1 24 0c0 5-3 10-12 20z" fill="#fff" />;
const Clock = <><circle r="11" fill="none" stroke="#fff" strokeWidth="3.4" /><path d="M0-6v6l5 3" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" /></>;
const Person = <><circle cy="-5" r="5.5" fill="#fff" /><path d="M-10 11a10 9 0 0 1 20 0z" fill="#fff" /></>;
const Phone = <><rect x="-7" y="-12" width="14" height="24" rx="3.4" fill="#fff" /><rect x="-2.5" y="7" width="5" height="2" rx="1" fill="#0f8f6a" /></>;
const Photo: React.FC = () => (
  <g>
    <rect x="62" y="38" width="116" height="124" rx="13" className="sx-paper" />
    <rect x="71" y="47" width="98" height="78" rx="7" fill="#8fc7f0" />
    <path d="M71 118l26-30 19 19 16-15 37 33v0a7 7 0 0 1-7 7H78a7 7 0 0 1-7-7z" fill="#3f9d74" />
    <circle cx="148" cy="66" r="9" fill="#ffd977" />
    <rect x="71" y="136" width="62" height="6" rx="3" className="sx-ink" /><rect x="71" y="148" width="40" height="6" rx="3" className="sx-ink" />
  </g>
);
const TAGS: [number, number, React.ReactNode, string][] = [[44, 62, Pin, '#e2554d'], [198, 54, Clock, '#3b82f6'], [36, 134, Person, '#8b5cf6'], [204, 128, Phone, '#0f8f6a']];
const Tag: React.FC<{ at: number; go?: boolean }> = ({ at, go }) => {
  const [x, y, drawing, colour] = TAGS[at];
  return <g transform={`translate(${x} ${y})`}><g className={go ? 'ss-gone' : 'ss-tag'} style={{ '--n': at, '--x': `${(120 - x) * 0.5}px`, '--y': `${(98 - y) * 0.5}px` } as React.CSSProperties}><rect x="-20" y="-20" width="40" height="40" rx="12" fill={colour} />{drawing}</g></g>;
};
export const DataScene: React.FC = () => <Frame><Photo />{TAGS.map((_, i) => <Tag key={i} at={i} />)}</Frame>;
export const CleanScene: React.FC = () => (
  <Frame>
    <Photo />{TAGS.map((_, i) => <Tag key={i} at={i} go />)}
    <g className="ss-sweep"><rect x="60" y="30" width="5" height="140" rx="2.5" fill="#5fd0a4" /></g>
    <circle cx="176" cy="160" r="20" fill="#0f8f6a" /><path d="M167 160l6 6 12-13" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" className="sx-tick" />
  </Frame>
);
export const TakeScene: React.FC = () => (
  <Frame>
    <rect x="46" y="28" width="104" height="138" rx="13" className="sx-paper" />
    {[48, 62, 76, 128, 142].map((y, i) => <rect key={y} x="60" y={y} width={[74, 60, 68, 76, 52][i]} height="6" rx="3" className="sx-ink" />)}
    <rect x="60" y="90" width="76" height="30" rx="5" className="sx-veil" />
    <g transform="translate(182 54)"><g className="ss-out" style={{ '--n': 0 } as React.CSSProperties}><rect x="-26" y="-20" width="52" height="40" rx="9" fill="#3b82f6" />{[-10, 0, 10].map((y) => <path key={y} d={`M-17 ${y}h34`} stroke="#fff" strokeWidth="2.6" opacity=".85" />)}<path d="M-6-13v26M8-13v26" stroke="#fff" strokeWidth="2.6" opacity=".85" /></g></g>
    <g transform="translate(196 106)"><g className="ss-out" style={{ '--n': 1 } as React.CSSProperties}><rect x="-22" y="-18" width="44" height="36" rx="9" fill="#e8649a" /><path d="M-14 11l10-13 8 9 5-5 7 9z" fill="#fff" /><circle cx="8" cy="-8" r="3.6" fill="#fff" /></g></g>
    <g transform="translate(174 154)"><g className="ss-out" style={{ '--n': 2 } as React.CSSProperties}><rect x="-20" y="-14" width="40" height="28" rx="9" fill="#0f8f6a" /><path d="M-5 4a6 6 0 0 1 0-8h3M5-4a6 6 0 0 1 0 8H2M-3 0h6" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" /></g></g>
  </Frame>
);
export const CheckScene: React.FC = () => (
  <Frame>
    <rect x="48" y="26" width="112" height="146" rx="13" className="sx-paper" />
    {[46, 60, 74, 88, 102, 116, 130, 144].map((y, i) => <rect key={y} x="62" y={y} width={[82, 70, 78, 64, 82, 58, 74, 46][i]} height="6" rx="3" className={i === 2 || i === 5 ? 'ss-sign' : 'sx-ink'} style={{ '--n': i } as React.CSSProperties} />)}
    <g className="ss-lens"><circle cx="150" cy="118" r="33" fill="rgba(255,255,255,.16)" stroke="#0f8f6a" strokeWidth="8" /><path d="M174 142l24 24" stroke="#0f8f6a" strokeWidth="11" strokeLinecap="round" /></g>
  </Frame>
);
