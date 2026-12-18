//! Biology: DNA and RNA sequences — complement, transcription, translation with the
//! standard genetic code (NCBI translation table 1), GC content.

use super::{fmt, Ask, Work};
use serde_json::json;

const BASES: &str = "TCAG";
const AMINO: &str = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

/// Standard code: codon (DNA letters) → one-letter amino acid ('*' = stop).
pub(crate) fn codon(c: &[u8]) -> Option<char> {
    let idx = |b: u8| BASES.bytes().position(|x| x == b);
    let (a, b, d) = (idx(c[0])?, idx(c[1])?, idx(c[2])?);
    AMINO.chars().nth(a * 16 + b * 4 + d)
}

pub(crate) fn dna(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "dna",
        "rna",
        "sequenz",
        "sequence",
        "codon",
        "traduci",
        "translate",
        "trascri",
        "transcri",
        "complementar",
        "complement",
        "gc",
    ]) {
        return None;
    }
    let re = re!(r"\b([ACGTUacgtu]{6,})\b");
    let raw = re.captures(ask.raw)?.get(1)?.as_str().to_uppercase();
    if raw.len() > 3000 {
        return None;
    }
    let is_rna = raw.contains('U');
    let dna: String = raw.replace('U', "T");
    let comp: String = dna
        .chars()
        .map(|c| match c {
            'A' => 'T',
            'T' => 'A',
            'G' => 'C',
            _ => 'G',
        })
        .collect();
    let rev_comp: String = comp.chars().rev().collect();
    let mrna = dna.replace('T', "U");
    let gc =
        dna.chars().filter(|c| *c == 'G' || *c == 'C').count() as f64 / dna.len() as f64 * 100.0;
    // Translate from the first ATG if there is one, else from the start.
    let start = dna.find("ATG").unwrap_or(0);
    let mut protein = String::new();
    for c in dna.as_bytes()[start..].chunks(3).filter(|c| c.len() == 3) {
        let aa = codon(c)?;
        if aa == '*' {
            protein.push('*');
            break;
        }
        protein.push(aa);
    }
    let wants_translate = ask.has(&[
        "traduci",
        "translate",
        "proteina",
        "protein",
        "aminoacid",
        "amino acid",
    ]);
    let wants_comp = ask.has(&["complementar", "complement"]);
    let wants_mrna = ask.has(&["trascri", "transcri", "mrna"]);
    let summary = if wants_translate {
        format!("{}: {protein}", ask.t("Proteina", "Protein"))
    } else if wants_comp {
        format!(
            "{}: {comp} ({} 5'→3': {rev_comp})",
            ask.t(
                "Filamento complementare 3'→5'",
                "Complementary strand 3'→5'"
            ),
            ask.t("inverso", "reverse")
        )
    } else if wants_mrna {
        format!("mRNA: {mrna}")
    } else {
        format!("GC = {}%", fmt(gc, 4))
    };
    Some(
        Work::new("dna_tools", ask.t("Sequenza nucleotidica", "Nucleotide sequence"))
            .step(ask.t("Sequenza", "Sequence"), format!("{} {} ({} nt)", if is_rna { "RNA" } else { "DNA" }, raw, raw.len()))
            .step(ask.t("Codice genetico", "Genetic code"), ask.t("standard (tabella NCBI 1), lettura dal primo ATG", "standard (NCBI table 1), read from the first ATG"))
            .step("GC", format!("{}%", fmt(gc, 4)))
            .result(summary, json!({"complement": comp, "reverse_complement": rev_comp, "mrna": mrna, "protein": protein, "gc_percent": gc})),
    )
}
