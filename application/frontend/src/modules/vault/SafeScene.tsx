/** Private Vault › Files, with nothing in it yet: a picture, a page and a folder go into the safe, its door falls shut and the wheel turns. Once. */
import React from 'react';

const at = (i: number): React.CSSProperties => ({ '--n': i } as React.CSSProperties);
export const SafeScene: React.FC = () => (
  <svg className="vf-safe" viewBox="0 0 260 190" width="260" height="190" aria-hidden="true">
    <ellipse cx="130" cy="178" rx="86" ry="8" className="vf-floor" />
    <path d="M72 164h22v12H76zM166 164h22l-4 12h-18z" fill="#264a6c" />
    <rect x="54" y="42" width="152" height="126" rx="20" fill="#3d6f9e" /><path d="M54 62a20 20 0 0 1 20-20h112a20 20 0 0 1 20 20v4H54z" fill="#5a90c4" />
    <rect x="68" y="56" width="124" height="98" rx="12" fill="#12263a" /><path d="M76 124h108" stroke="#2a4c6d" strokeWidth="4" strokeLinecap="round" />
    <clipPath id="sv-in"><path d="M-60-80h380v234H-60z" /></clipPath>
    <g clipPath="url(#sv-in)">
      <g className="vf-in" style={at(0)}><g transform="translate(97 99)"><rect x="-21" y="-17" width="42" height="36" rx="6" fill="#fff" /><rect x="-17" y="-13" width="34" height="28" rx="3" fill="#8fd0f5" /><path d="M-17 10l11-12 9 8 6-5 8 8v3a3 3 0 0 1-3 3h-28a3 3 0 0 1-3-3z" fill="#3f9d74" /><circle cx="9" cy="-6" r="3.8" fill="#ffd25e" /></g></g>
      <g className="vf-in" style={at(1)}><g transform="translate(133 97)"><path d="M-14-22H7l9 9v34a3 3 0 0 1-3 3h-27a3 3 0 0 1-3-3v-40a3 3 0 0 1 3-3z" fill="#fff" /><path d="M7-22l9 9H7z" fill="#c9d3e6" /><path d="M-10-5H9M-10 3H9M-10 11H3" stroke="#9fb0cc" strokeWidth="3.4" strokeLinecap="round" /></g></g>
      <g className="vf-in" style={at(2)}><g transform="translate(167 102)"><path d="M-19-14h13l5 6h20v23a4 4 0 0 1-4 4h-30a4 4 0 0 1-4-4z" fill="#e39a2c" /><path d="M-19-3h38v18a4 4 0 0 1-4 4h-30a4 4 0 0 1-4-4z" fill="#ffc255" /></g></g>
    </g>
    <g className="vf-door">
      <rect x="62" y="50" width="136" height="110" rx="14" fill="#6ba1d4" /><rect x="71" y="59" width="118" height="92" rx="9" fill="#4f86ba" /><path d="M71 82h118" stroke="#fff" strokeOpacity=".12" strokeWidth="2" />
      <rect x="57" y="68" width="10" height="22" rx="4" fill="#b5d3ec" /><rect x="57" y="120" width="10" height="22" rx="4" fill="#b5d3ec" />
      <circle cx="130" cy="105" r="30" fill="#34628e" /><circle cx="130" cy="105" r="25" fill="#eaf4fb" />
      <g transform="translate(130 105)"><g className="vf-wheel"><path d="M0-31v62M-27-15.5l54 31M-27 15.5l54-31" stroke="#b5d3ec" strokeWidth="6" strokeLinecap="round" /><circle r="14" fill="#fff" stroke="#b5d3ec" strokeWidth="4" /></g></g>
      <circle cx="130" cy="105" r="4.5" fill="#3d6f9e" />
    </g>
  </svg>
);
