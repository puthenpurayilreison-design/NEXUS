/** A formula in LaTeX, as AIs write them, turned into MathML: the browser itself draws it, with fractions, roots and powers in their place.
 *  A name that is not known is written as it is, so nothing of an answer is ever lost. No page here: it can be tried alone (qa/ai_text.mjs). */

export interface MathNode { tag: string; text?: string; kids?: MathNode[]; at?: Record<string, string> }

interface Tok { k: 'cmd' | 'open' | 'close' | 'sup' | 'sub' | 'amp' | 'num' | 'id' | 'op' | 'space'; v: string }

const table = (s: string): Map<string, string> => new Map(s.trim().split(/\s+/).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)] as const; }));
/** Letters and signs that are read as names of things. */
const LETTERS = table(`alpha=α beta=β gamma=γ delta=δ epsilon=ϵ varepsilon=ε zeta=ζ eta=η theta=θ vartheta=ϑ iota=ι kappa=κ lambda=λ mu=μ nu=ν xi=ξ pi=π varpi=ϖ rho=ρ
  varrho=ϱ sigma=σ varsigma=ς tau=τ upsilon=υ phi=ϕ varphi=φ chi=χ psi=ψ omega=ω Gamma=Γ Delta=Δ Theta=Θ Lambda=Λ Xi=Ξ Pi=Π Sigma=Σ Upsilon=Υ Phi=Φ Psi=Ψ Omega=Ω
  infty=∞ partial=∂ nabla=∇ hbar=ℏ ell=ℓ Re=ℜ Im=ℑ aleph=ℵ emptyset=∅ varnothing=∅ angle=∠ triangle=△ degree=° prime=′ ldots=… dots=… cdots=⋯ dotsc=… dotsb=⋯ vdots=⋮ ddots=⋱
  top=⊤ bot=⊥ checkmark=✓ imath=ı jmath=ȷ euro=€ pounds=£ copyright=© dag=† clubsuit=♣ heartsuit=♥`);
/** Signs that stand between two things. */
const SIGNS = table(`times=× cdot=⋅ div=÷ pm=± mp=∓ ast=∗ star=⋆ circ=∘ bullet=∙ oplus=⊕ ominus=⊖ otimes=⊗ odot=⊙ le=≤ leq=≤ leqslant=⩽ ge=≥ geq=≥ geqslant=⩾ ll=≪ gg=≫ ne=≠ neq=≠ approx=≈ approxeq=≊
  equiv=≡ cong=≅ sim=∼ simeq=≃ propto=∝ doteq=≐ in=∈ notin=∉ ni=∋ subset=⊂ supset=⊃ subseteq=⊆ supseteq=⊇ subsetneq=⊊ supsetneq=⊋ cup=∪ cap=∩ setminus=∖ wedge=∧ land=∧ vee=∨ lor=∨ neg=¬ lnot=¬
  forall=∀ exists=∃ nexists=∄ to=→ rightarrow=→ longrightarrow=⟶ Rightarrow=⇒ Longrightarrow=⟹ implies=⟹ leftarrow=← gets=← longleftarrow=⟵ Leftarrow=⇐ impliedby=⟸ leftrightarrow=↔ Leftrightarrow=⇔ iff=⟺
  mapsto=↦ hookrightarrow=↪ rightharpoonup=⇀ rightleftharpoons=⇌ uparrow=↑ downarrow=↓ updownarrow=↕ Uparrow=⇑ Downarrow=⇓ nearrow=↗ searrow=↘ perp=⊥ parallel=∥ mid=∣ nmid=∤ vdash=⊢ models=⊨ therefore=∴ because=∵
  colon=: lt=< gt=> surd=√ backslash=\\ lbrace={ rbrace=} langle=⟨ rangle=⟩ lfloor=⌊ rfloor=⌋ lceil=⌈ rceil=⌉ lvert=| rvert=| vert=| lVert=‖ rVert=‖ Vert=‖ lbrack=[ rbrack=]`);
/** Those that carry their limits above and below. */
const BIG = table('sum=∑ prod=∏ coprod=∐ bigcup=⋃ bigcap=⋂ bigoplus=⨁ bigotimes=⨂ bigvee=⋁ bigwedge=⋀ lim=lim max=max min=min sup=sup inf=inf limsup=lim_sup liminf=lim_inf');
const INTEGRALS = table('int=∫ iint=∬ iiint=∭ oint=∮');
const FUNCTIONS = new Set('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det dim ker deg gcd lcm hom arg Pr mod'.split(' '));
const ACCENTS = table('vec=→ hat=^ widehat=^ bar=‾ overline=‾ dot=˙ ddot=¨ tilde=~ widetilde=~ overrightarrow=→ overbrace=⏞ acute=´ grave=` check=ˇ');
const UNDER = table('underline=_ underbrace=⏟');
const SPACES = table(',=0.17em :=0.22em ;=0.28em !=-0.17em quad=1em qquad=2em enspace=0.5em thinspace=0.17em medspace=0.22em thickspace=0.28em space=0.28em');
const DOUBLE = table('R=ℝ N=ℕ Z=ℤ Q=ℚ C=ℂ P=ℙ H=ℍ E=𝔼 F=𝔽 K=𝕂 1=𝟙');
/** Said for the printer, with nothing to see. */
const SILENT = new Set('displaystyle textstyle scriptstyle limits nolimits nonumber notag hline centering big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr mathstrut strut allowbreak'.split(' '));
const PAIRS: Record<string, [string, string]> = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''] };

const mo = (text: string, at?: Record<string, string>): MathNode => ({ tag: 'mo', text, at });
const mi = (text: string, upright = false): MathNode => ({ tag: 'mi', text, at: upright && [...text].length === 1 ? { mathvariant: 'normal' } : undefined });
const row = (kids: MathNode[]): MathNode => (kids.length === 1 ? kids[0] : { tag: 'mrow', kids });
const gap = (width: string): MathNode => ({ tag: 'mspace', at: { width } });

function lex(src: string): Tok[] {
  const out: Tok[] = [], re = /\\([A-Za-z]+)\*?|\\([\s\S])|(\d+(?:[.,]\d+)*)|(\p{L})|(\s+)|([\s\S])/gu;
  for (const m of src.replace(/(\d)\{([.,])\}(?=\d)/g, '$1$2').matchAll(re)) {
    if (m[1] ?? m[2]) out.push({ k: 'cmd', v: m[1] ?? m[2] });
    else if (m[3]) out.push({ k: 'num', v: m[3] });
    else if (m[4]) out.push({ k: 'id', v: m[4] });
    else if (m[5]) out.push({ k: 'space', v: ' ' });
    else out.push({ k: ({ '{': 'open', '}': 'close', '^': 'sup', _: 'sub', '&': 'amp' } as const)[m[6] as '{'] ?? 'op', v: m[6] });
  }
  return out;
}

class Reader {
  private i = 0;
  private deep = 0;
  constructor(private readonly t: Tok[]) {}

  private skip(): void { while (this.t[this.i]?.k === 'space') this.i += 1; }
  private peek(): Tok | undefined { this.skip(); return this.t[this.i]; }
  private isCmd(...names: string[]): boolean { const x = this.peek(); return x?.k === 'cmd' && names.includes(x.v); }

  /** Everything up to what closes it, or to the end: an answer that is still being written has no end yet. */
  all(stop: () => boolean): MathNode[] {
    const out: MathNode[] = [];
    for (let x = this.peek(); x && !stop(); x = this.peek()) { const was = this.i, n = this.scripts(); if (n) out.push(n); if (this.i === was) this.i += 1; }
    return out;
  }
  whole(): MathNode[] { const out = this.lines(() => false); return out.length === 1 ? out[0].flat() : [this.grid(out, 'ma-lines')]; }

  /** Rows of cells: \\ ends a row, & a cell. */
  private lines(stop: () => boolean): MathNode[][][] {
    const rows: MathNode[][][] = [[]];
    for (;;) {
      rows.at(-1)!.push(this.all(() => stop() || this.isCmd('\\', 'cr', 'newline') || this.peek()?.k === 'amp'));
      const x = this.peek(); if (!x || stop()) break;
      this.i += 1; if (x.k !== 'amp') rows.push([]);
    }
    if (rows.length > 1 && rows.at(-1)!.every((c) => !c.length)) rows.pop();
    return rows;
  }
  private grid(rows: MathNode[][][], look: string): MathNode {
    return { tag: 'mtable', at: { class: look }, kids: rows.map((r) => ({ tag: 'mtr', kids: r.map((c) => ({ tag: 'mtd', kids: c })) })) };
  }

  /** One thing with what hangs on it: a power, an index, a dash. */
  private scripts(): MathNode | null {
    const head = this.peek(), big = head?.k === 'cmd' && (BIG.has(head.v) || head.v === 'underbrace' || head.v === 'overbrace');
    const base = this.atom(); if (!base) return null;
    let up: MathNode[] = [], down: MathNode[] = [];
    for (let x = this.peek(); x; x = this.peek()) {
      if (x.k === 'op' && x.v === "'") { this.i += 1; up.push(mo('′')); } else if (x.k === 'sup') { this.i += 1; up.push(this.arg()); } else if (x.k === 'sub') { this.i += 1; down.push(this.arg()); } else if (this.isCmd('limits', 'nolimits')) this.i += 1; else break;
    }
    if (!up.length && !down.length) return base;
    // An angle in degrees is written ^\circ.
    up = up.map((n) => (n.text === '∘' ? mo('°') : n)); down = down.map((n) => n);
    const kids = [base, ...(down.length ? [row(down)] : []), ...(up.length ? [row(up)] : [])];
    return { tag: big ? (down.length && up.length ? 'munderover' : down.length ? 'munder' : 'mover') : down.length && up.length ? 'msubsup' : down.length ? 'msub' : 'msup', kids };
  }

  /** What a command takes: {…}, or the next thing alone (\frac12 is a half). */
  private arg(): MathNode {
    const x = this.peek(); if (!x || x.k === 'close') return { tag: 'mrow', kids: [] };
    if (x.k === 'num' && x.v.length > 1) { this.t[this.i] = { k: 'num', v: x.v.slice(1) }; return { tag: 'mn', text: x.v[0] }; }
    return this.atom() ?? { tag: 'mrow', kids: [] };
  }
  /** The letters inside {…}, as they are written. */
  private raw(): string {
    if (this.peek()?.k !== 'open') { const x = this.t[this.i]; if (x) this.i += 1; return x?.v ?? ''; }
    this.i += 1; let s = '', level = 1;
    for (; this.i < this.t.length; this.i += 1) {
      const x = this.t[this.i]; if (x.k === 'open') level += 1; if (x.k === 'close' && (level -= 1) === 0) { this.i += 1; break; }
      s += x.k === 'cmd' ? (SPACES.has(x.v) || x.v === ' ' ? ' ' : LETTERS.get(x.v) ?? SIGNS.get(x.v) ?? (/^[A-Za-z]/.test(x.v) ? `\\${x.v}` : x.v)) : x.k === 'open' || x.k === 'close' ? '' : x.v;
    }
    return s;
  }
  private fence(): string {
    const x = this.peek(); if (!x) return ''; this.i += 1;
    return x.v === '.' ? '' : x.k === 'cmd' ? (x.v === '{' || x.v === '}' ? x.v : x.v === '|' ? '‖' : SIGNS.get(x.v) ?? '') : x.v;
  }

  private atom(): MathNode | null {
    const x = this.peek(); if (!x) return null;
    this.i += 1; if (this.deep > 80) return null; // a thousand roots, one inside the other, are not a formula
    this.deep += 1; try { return this.thing(x); } finally { this.deep -= 1; }
  }
  private thing(x: Tok): MathNode | null {
    if (x.k === 'num') return { tag: 'mn', text: x.v };
    if (x.k === 'id') return mi(x.v);
    if (x.k === 'open') { const kids = this.all(() => this.peek()?.k === 'close'); this.i += 1; return kids.length === 1 ? kids[0] : { tag: 'mrow', kids }; }
    if (x.k === 'sup' || x.k === 'sub') { this.i -= 1; return { tag: 'mrow', kids: [] }; }
    if (x.v === '~') return gap('0.28em');
    if (x.k === 'op') return mo(({ '-': '−', '*': '∗' } as Record<string, string>)[x.v] ?? x.v, /[()[\]|/]/.test(x.v) ? { stretchy: 'false' } : undefined);
    if (x.k !== 'cmd') return null;
    return this.command(x.v);
  }

  private command(name: string): MathNode | null {
    const known = LETTERS.get(name), sign = SIGNS.get(name);
    if (known) return mi(known, /[^\p{Ll}]/u.test(known));
    if (sign) return mo(sign, /[|‖⟨⟩⌊⌋⌈⌉{}[\]]/.test(sign) ? { stretchy: 'false' } : undefined);
    if (BIG.has(name)) return mo(BIG.get(name)!.replace('_', ' '), { movablelimits: 'true' });
    if (INTEGRALS.has(name)) return mo(INTEGRALS.get(name)!);
    if (SPACES.has(name) || name === ' ' || name === '\n') return gap(SPACES.get(name) ?? '0.28em');
    if (SILENT.has(name)) return null;
    if (FUNCTIONS.has(name)) { const next = this.peek(); return next && next.k !== 'op' && next.k !== 'sup' && next.k !== 'sub' && next.k !== 'close' ? { tag: 'mrow', kids: [mi(name), gap('0.17em')] } : mi(name); }
    if (/^[dtc]?frac$/.test(name)) return { tag: 'mfrac', kids: [this.arg(), this.arg()] };
    if (/^[dt]?binom$/.test(name)) return { tag: 'mrow', kids: [mo('('), { tag: 'mfrac', at: { linethickness: '0' }, kids: [this.arg(), this.arg()] }, mo(')')] };
    if (name === 'sqrt') {
      if (this.peek()?.v !== '[') return { tag: 'msqrt', kids: [this.arg()] };
      this.i += 1; const n = this.all(() => this.peek()?.v === ']'); this.i += 1;
      return { tag: 'mroot', kids: [this.arg(), row(n)] };
    }
    if (name === 'left') {
      const a = this.fence(), kids = this.all(() => this.isCmd('right')); let b = '';
      if (this.isCmd('right')) { this.i += 1; b = this.fence(); }
      return { tag: 'mrow', kids: [...(a ? [mo(a, { stretchy: 'true', form: 'prefix' })] : []), ...kids, ...(b ? [mo(b, { stretchy: 'true', form: 'postfix' })] : [])] };
    }
    if (name === 'right' || name === 'middle') { const b = this.fence(); return b ? mo(b) : null; }
    if (name === 'begin') {
      const what = this.raw().replace('*', ''); if (what === 'array' && this.peek()?.k === 'open') this.raw();
      const rows = this.lines(() => this.isCmd('end')); if (this.isCmd('end')) { this.i += 1; this.raw(); }
      const [a, b] = PAIRS[what] ?? ['', ''], body = this.grid(rows, what === 'cases' ? 'ma-cases' : /matrix|array/.test(what) ? 'ma-matrix' : 'ma-lines');
      return a || b ? { tag: 'mrow', kids: [mo(a, { stretchy: 'true', form: 'prefix' }), body, ...(b ? [mo(b, { stretchy: 'true', form: 'postfix' })] : [])] } : body;
    }
    if (name === 'end') { this.raw(); return null; }
    if (/^(text|textrm|textnormal|textit|textbf|textsf|texttt|mbox|hbox)$/.test(name)) return { tag: 'mtext', text: this.raw().replace(/^ | $/g, '\u00a0'), at: name === 'textbf' ? { class: 'ma-b' } : undefined };
    if (name === 'mathbb') { const s = this.raw(); return mi([...s].map((c) => DOUBLE.get(c) ?? c).join(''), true); }
    if (/^(mathrm|operatorname|mathsf|mathtt|mathcal|mathscr|mathfrak|mathit)$/.test(name)) {
      const from = this.i, s = this.raw(); if (/^[\p{L}\p{N}. ]+$/u.test(s)) return mi(s.trim(), name !== 'mathit');
      this.i = from; return this.arg();
    }
    if (/^(mathbf|boldsymbol|bm|pmb)$/.test(name)) return { tag: 'mrow', at: { class: 'ma-b' }, kids: [this.arg()] };
    if (ACCENTS.has(name)) return { tag: 'mover', at: { accent: 'true' }, kids: [this.arg(), mo(ACCENTS.get(name)!, { stretchy: /^(over|wide|bar)/.test(name) ? 'true' : 'false' })] };
    if (UNDER.has(name)) return { tag: 'munder', kids: [this.arg(), mo(UNDER.get(name)!, { stretchy: 'true' })] };
    if (name === 'overset' || name === 'stackrel') { const a = this.arg(); return { tag: 'mover', kids: [this.arg(), a] }; }
    if (name === 'underset') { const a = this.arg(); return { tag: 'munder', kids: [this.arg(), a] }; }
    if (name === 'xrightarrow') return { tag: 'mover', kids: [mo('→', { stretchy: 'true' }), this.arg()] };
    if (name === 'boxed' || name === 'fbox') return { tag: 'mrow', at: { class: 'ma-box' }, kids: [this.arg()] };
    if (/^(textcolor|color|colorbox)$/.test(name)) { this.raw(); return name === 'color' ? null : this.arg(); }
    if (/^(cancel|bcancel|xcancel|mathord|mathop|mathbin|mathrel|ensuremath)$/.test(name)) return this.arg();
    if (/^(phantom|hphantom|vphantom|label|vspace|hspace)$/.test(name)) { this.raw(); return null; }
    if (name === 'tag') return { tag: 'mtext', text: `\u2003(${this.raw()})` };
    if (name === 'pmod') return { tag: 'mrow', kids: [mo('('), mi('mod'), gap('0.28em'), this.arg(), mo(')')] };
    if (name === 'bmod') return { tag: 'mrow', kids: [gap('0.22em'), mi('mod'), gap('0.22em')] };
    if (name === 'not') { const n = this.atom(); return n?.text ? { ...n, text: n.text === '=' ? '≠' : n.text === '∈' ? '∉' : `${n.text}\u0338` } : n; }
    if (name === 'ce') return chemistry(this.raw());
    if (name === '\\') return null;
    if (name === '|') return mo('‖', { stretchy: 'false' });
    return /^[A-Za-z]/.test(name) ? mi(name) : mo(name, { stretchy: 'false' });
  }
}

/** \ce{2H2 + O2 -> 2H2O}: a number after a letter is how many of it there are. */
function chemistry(s: string): MathNode {
  const kids: MathNode[] = [];
  for (const m of s.matchAll(/(<=>|<->|->|<-)|\^\s?(\d*[+-])|([\p{L})\]])(\d+)|(\p{L})|(\d+)|(\s+)|([\s\S])/gu)) {
    const [, arrow, charge, of, many, letter, number, space, other] = m;
    if (arrow) kids.push(mo(({ '->': '→', '<-': '←', '<->': '↔', '<=>': '⇌' } as Record<string, string>)[arrow]));
    else if (charge) kids.push({ tag: 'msup', kids: [kids.pop() ?? { tag: 'mrow', kids: [] }, { tag: 'mtext', text: charge.replace('-', '−') }] });
    else if (of) kids.push({ tag: 'msub', kids: [mi(of, true), { tag: 'mn', text: many }] });
    else if (letter) kids.push(mi(letter, true));
    else if (number) kids.push({ tag: 'mn', text: number });
    else if (space) kids.push(gap('0.17em'));
    else kids.push(mo(other, { stretchy: 'false' }));
  }
  return { tag: 'mrow', kids };
}

/** The whole formula; `block` when it stands on a line of its own. */
export function mathOf(src: string, block = false): MathNode {
  return { tag: 'math', at: block ? { display: 'block' } : undefined, kids: [row(new Reader(lex(src.trim())).whole())] };
}
