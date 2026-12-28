//! The field a question belongs to, and how somebody of that field answers. Only for questions that are plainly of a field: "consigliami una
//! serie TV" is not electrical engineering, a "giornata" has nothing of RNA, and a "cv" for a new job is no horsepower.

use std::sync::OnceLock;

/// A field, the words that are enough alone, and those that need another one beside them. A word is looked for where a word begins;
/// a space at its end says that it ends there too ("gene " is not in "genere").
const FIELDS: &[(&str, &str, &str)] = &[
    (
        "cybersecurity",
        "sha256|sha-256|sha1|sha-1|md5|jwt|cvss|cve-|phishing|malware|ransomware|firewall|cifratur|crittograf|encrypt|vulnerabilit|bcrypt|sicurezza informatica|cybersecurity|tls |2fa |autenticazione a due|two-factor|hash |password sicur|password robust|strong password|password strength|robusta la password|robusta è la password|hash:",
        "password|hash|autenticazion|authentication|sicura |secure |forte |robust|debole |strong|weak ",
    ),
    (
        "computing",
        "sottoret|subnet|cidr|ipv4|ipv6|indirizzo ip|indirizzi ip|ip address|dns |tcp |udp |chmod|permessi unix|unix permission|regex|espressione regolare|espressioni regolari|regular expression|algoritm|algorithm|sistema operativo|operating system|linguaggio di programmazione|programming language|compilator|compiler|codice http|http status|status code|porta di rete|porta tcp|porta usa|quale porta|che porta|usa la porta|which port|what port|uses port",
        "database|sql |porta |port |http|router|switch|bit |byte|compilat|permessi",
    ),
    (
        "chemistry",
        "massa atomica|atomic mass|massa molare|molar mass|molarit|stechiometr|stoichiometr|configurazione elettronica|electron configuration|elettronegativ|electronegativ|redox|tavola periodica|periodic table|bilancia la reazione|bilancia l'equazione|bilancia:|bilancia |balance the|balance:|balance |reazione chimica|chemical reaction|legame covalente|legame ionico|legami chimici|covalent bond|ionic bond|moli |moles |mol |ph |numero atomico|atomic number|gas ideale|ideal gas|elemento chimico|chemical element|diluiz|diluire|dilut|stp |acido |acidi |acid ",
        "base |basi |ossid|oxid|reazion|reaction|legam|bond |valenza|atomic|atomo|atomi |molecol|molecul|gas |element|soluzione|solution",
    ),
    (
        "electrical",
        "ohm |ohm's law|resistor|condensator|capacitor|induttanz|inductance|codice colori|codice dei colori|color code|transistor|diodo|diodi |diode|in parallelo|in parallel |circuito elettrico|electric circuit|cortocircuit|short circuit|corrente alternata|corrente continua|alternating current|direct current|corrente assorb|corrente elettrica|electric current",
        "tensione|voltage|corrente |current |resistenz|watt |circuit|in serie |in series |volt |ampere",
    ),
    (
        "logistics",
        "spazio di frenata|frenata|distanza di arresto|spazio di arresto|stopping distance|braking distance|carico utile|consumo di carburante|fuel consumption|warehouse|rimorchi|pallet|l/100 km|litri per 100|litri ogni 100|carico per asse|axle",
        "braking|arrest|pneumatic|tyre|tires |carico |camion|truck|carburante|gasolio|diesel|fuel|autonomia|range |spedizion|shipping|magazzino|trailer|asse |assi |consumo|consuma|litri |liters |litres |serbatoio|tank ",
    ),
    (
        "mechanics",
        "ingranag|gear ratio|gears |gear with|puleg|pulley|coppia motrice|coppia massima|coppia di serraggio|torque|rpm |giri al minuto|giri/min|cilindro idraulico|martinetto idraulico|hydraulic cylinder|hydraulic press|pressa idraulica|horsepower|cavalli vapore|albero motore|crankshaft|rapporto di trasmissione",
        "coppia |kw |gear|giri |motore |engine |trasmission|transmission|frizion|clutch|piston|cv |cavalli |freni |brakes |albero |shaft|cuscinett|bearing|denti |teeth |pistone|idraulic|hydraulic",
    ),
    (
        "astronomy",
        "keplero|kepler|velocità di fuga|escape velocity|anno luce|anni luce|light-year|light year|galassi|galax|nettuno|neptune|urano |uranus|telescopio|telescope|big bang|buco nero|buchi neri|black hole|eclissi |sistema solare|solar system|pianet|planet|periodo orbitale|orbital period|raggio di marte|massa del sole|massa della luna|massa di marte|massa di giove",
        "stella |stelle |star |stars |orbit|luna |moon |sole |sun |marte |mars |giove |jupiter|saturn|venere |venus |mercurio |mercury |eclipse|satellit|gravità|gravity|diametro|diameter|raggio |radius|temperatura media|average temperature|distanza|distance|periodo |period ",
    ),
    (
        "earth",
        "terremot|earthquake|magnitudo|sismic|sismog|seismic|seismog|vulcano |vulcani|volcan|mohs|placca tettonica|placche|tettonic|plate tecton|crosta terrestre|earth's crust|nucleo terrestre|nucleo della terra|earth's core|inner core|outer core|mantello terrestre|earth's mantle|scala richter|nucleo interno|nucleo esterno",
        "minerale|mineral |roccia|rocce|rock |rocks |crosta|crust|mantello|mantle|nucleo |atmosfera|atmosphere|clima|climate|erosion|fossil|magnitude|durezza|hardness|terra |earth|profondità|spessore|depth|thickness",
    ),
    (
        "biology",
        "dna |rna |mrna |cellula |cellule |cell membrane|mitocondri|mitochondri|fotosintesi|photosynthesis|codon|bacteri|mitosi|meiosi|cromosom|chromosom|enzim|enzyme|sintesi proteica|protein synthesis|amminoacid|amino acid",
        "gene |geni |genes |genetic|protein|evoluzion|evolution|batteri |virus|organism|ecosistem|ecosystem|cell |cells ",
    ),
    (
        "physics",
        "caduta libera|free fall|energia cinetica|kinetic energy|energia potenziale|potential energy|quantità di moto|termodinamic|thermodynamic|calore specifico|specific heat|elettromagnet|electromagnet|relatività|theory of relativity|meccanica quantistica|quantum mechanic|lunghezza d'onda|wavelength|forza di gravità|accelerazion|acceleration|joule|newton |moto uniform|uniformly accelerat|moto rettilineo|lente |lente:|lens |lens:|lavoro di una forza|work done by|legge di|law of|densità|density|costante di|frequenza",
        "velocità|velocity|speed|moto |forza|force |energia|energy|potenza|power |onda |onde |wave|frequency|calore|heat|temperatur|pressione|pressure|massa |mass |momentum|gravit|ottica |optics|quantistic|quantum|relativity|costante|constant|cade |falls |altezza|height|metri |meters |kg |m/s|km/h",
    ),
    (
        "math",
        "equazion|equation|derivata|derivative|integrale|integral |integrate |x^2|x²|radice quadrata|radice cubica|square root|cube root|logaritm|logarithm|trigonometr|coseno|cosine|probability|polinom|polynomial|limite per x|limite per n|limit as|teorema|theorem|geometria|geometry|media aritmetica|deviazione standard|standard deviation|sistema lineare|system of equations|sistema:|system:|frazion|fraction|fattoriale|factorial|numero primo|prime number",
        "risolvi|solve|limite |limite:|limit |limit:|radic|root |probabilit|statistic|media di|media tra|mean of|matrice|matrici|matrix|seno |sine |sistema|system of|semplifica|simplify|somma |sum of|x |y ",
    ),
];

type Words = Vec<(&'static str, usize)>;
fn fields() -> &'static [(&'static str, Words)] {
    static F: OnceLock<Vec<(&'static str, Words)>> = OnceLock::new();
    F.get_or_init(|| {
        // A phrase says more than a word: "stopping distance" beats "reaction".
        let sure = |words: &'static str| words.split('|').map(|w| (w, 2 + w.trim().matches(' ').count()));
        let maybe = |words: &'static str| words.split('|').map(|w| (w, 1));
        FIELDS.iter().map(|(name, a, b)| (*name, sure(a).chain(maybe(b)).collect())).collect()
    })
}

/// The start of a question and its end are read: what was pasted between them does not say what is asked.
const READ: usize = 1500;

pub(crate) fn field_of(prompt: &str) -> Option<&'static str> {
    let text: std::borrow::Cow<str> = if prompt.len() <= 2 * READ {
        prompt.into()
    } else {
        let (a, b) = (prompt.floor_char_boundary(READ), prompt.ceil_char_boundary(prompt.len() - READ));
        format!("{} {}", &prompt[..a], &prompt[b..]).into()
    };
    let mut low = String::with_capacity(text.len() + 2);
    low.push(' ');
    for c in text.chars() {
        match c {
            '’' => low.push('\''),
            c if c.is_alphanumeric() || matches!(c, '\'' | '^' | '²' | '-' | '/' | ':') => low.extend(c.to_lowercase()),
            _ => low.push(' '),
        }
    }
    low.push(' ');
    // Which two letters stand side by side somewhere: a word whose first two do not is not looked for.
    let mut pairs = [0u64; 1024];
    for w in low.as_bytes().windows(2) {
        let p = usize::from(w[0]) << 8 | usize::from(w[1]);
        pairs[p >> 6] |= 1 << (p & 63);
    }
    let there = |w: &str| {
        let b = w.as_bytes();
        let p = usize::from(b[0]) << 8 | usize::from(b[1]);
        pairs[p >> 6] & (1 << (p & 63)) != 0 && low.match_indices(w).any(|(at, _)| !low[..at].chars().next_back().is_some_and(char::is_alphanumeric))
    };
    let mut best: Option<(&'static str, usize)> = None;
    for (name, words) in fields() {
        let score: usize = words.iter().filter(|(w, _)| there(w)).map(|(_, worth)| worth).sum();
        if score > 1 && best.is_none_or(|(_, s)| score > s) {
            best = Some((name, score));
        }
    }
    best.map(|(f, _)| f)
}

/// How an expert in the field answers, added to the model's instructions.
pub(crate) fn expert_style(field: &str) -> &'static str {
    match field {
        "math" => {
            "You answer as a senior mathematician: state the method, show each algebraic step, check the result by substitution, give exact forms before decimals."
        }
        "physics" => {
            "You answer as a senior physicist: list the data with SI units, name the law, substitute with units, check dimensions and order of magnitude, round to the significant figures of the data."
        }
        "chemistry" => {
            "You answer as a senior chemist: balanced equations, molar masses from the periodic table, units at every step (mol, g, L, mol/L), state the assumptions (ideal gas, complete dissociation)."
        }
        "electrical" => {
            "You answer as a senior electrical engineer: circuit quantities with units (V, A, Ω, W), name the law (Ohm, Kirchhoff, Joule), check the power, mention safety limits when real mains voltage is involved."
        }
        "mechanics" => {
            "You answer as a senior mechanical engineer and mechanic: gear and pulley ratios, torque, power and speed with units (N·m, kW, CV, rpm), materials and practical limits, safety when working on vehicles."
        }
        "logistics" => {
            "You answer as a senior transport and logistics instructor: stopping and braking distances, loads and axle limits, fuel and range, state the assumptions (reaction time, road friction) and the safety margin."
        }
        "computing" => {
            "You answer as a senior IT engineer: exact technical terms explained once, commands and addresses exact, standards named (RFC, IEEE, POSIX)."
        }
        "cybersecurity" => {
            "You answer as a senior security engineer, defensively only: explain risks and protections, how to check your own systems and data. Never give attack instructions, exploits, malware or ways around protections."
        }
        "earth" => {
            "You answer as a senior geologist and Earth scientist: processes, scales (time, depth, energy) with units, and the difference between observation and model."
        }
        "biology" => {
            "You answer as a senior biologist: correct terms explained, processes step by step, molecular detail where it matters, and what is established versus debated."
        }
        "astronomy" => {
            "You answer as a senior astronomer: real values with units and sources (NASA, IAU), orders of magnitude, and the physics behind them."
        }
        _ => "",
    }
}
