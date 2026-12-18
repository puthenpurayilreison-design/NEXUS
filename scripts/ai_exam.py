#!/usr/bin/env python3
"""Builds qa/ai_exam/questions.json: the exam of NEXUS AI's exact science tools.

Every expected value is computed here, independently of the Rust code, from the
formulas and the reference data. The engine test (science::tests::exam) runs the
tools on each question and compares. Run: python3 scripts/ai_exam.py
"""
import hashlib, json, math, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "application/backend/nexus-core/data/science")
elements = {e["symbol"]: e for e in json.load(open(os.path.join(DATA, "elements.json")))["elements"]}
planets = {b["key"]: b for b in json.load(open(os.path.join(DATA, "planets.json")))["bodies"]}
materials = {m["key"]: m for m in json.load(open(os.path.join(DATA, "materials.json")))["materials"]}
G0, CV, R = 9.80665, 735.49875, 8.314462618

Q = []


def q(field, question, expect, source, tol=1e-3):
    Q.append({"field": field, "question": question, "expect": expect, "tolerance": tol, "source": source})


def mm(formula):
    import re
    total, i = 0.0, 0
    def group(s):
        out, i = {}, 0
        while i < len(s):
            if s[i] == "(":
                depth, j = 1, i + 1
                while depth:
                    depth += {"(": 1, ")": -1}.get(s[j], 0); j += 1
                inner = group(s[i + 1:j - 1]); i = j
                m = re.match(r"\d*", s[i:]).group(); i += len(m); n = int(m or 1)
                for k, v in inner.items(): out[k] = out.get(k, 0) + v * n
            else:
                m = re.match(r"([A-Z][a-z]?)(\d*)", s[i:]); i += len(m.group())
                out[m.group(1)] = out.get(m.group(1), 0) + int(m.group(2) or 1)
        return out
    counts = {}
    for k, part in enumerate(formula.split("·")):
        f = 1
        if k:
            d = re.match(r"\d*", part).group(); part = part[len(d):]; f = int(d or 1)
        for e, n in group(part).items(): counts[e] = counts.get(e, 0) + n * f
    return sum(elements[e]["weight"] * n for e, n in counts.items())


SRC_MATH = "exact algebra; checked by substitution"
# ── math (≥12)
for a, b, c in [(1, -5, 6), (1, -7, 12), (2, -3, 1), (1, 2, -15), (3, -12, 0), (1, -4, 4)]:
    d = b * b - 4 * a * c
    roots = sorted({(-b - math.sqrt(d)) / (2 * a), (-b + math.sqrt(d)) / (2 * a)})
    q("math", f"Risolvi l'equazione {a}x^2 {'+' if b >= 0 else '-'} {abs(b)}x {'+' if c >= 0 else '-'} {abs(c)} = 0", {"real_solutions": roots}, SRC_MATH)
q("math", "Solve the equation 5x - 3 = 2x + 9", {"real_solutions": [4]}, SRC_MATH)
q("math", "Risolvi l'equazione 4x + 2 = 10", {"real_solutions": [2]}, SRC_MATH)
q("math", "Risolvi l'equazione x^3 - 6x^2 + 11x - 6 = 0", {"real_solutions": [1, 2, 3]}, SRC_MATH)
q("math", "Risolvi il sistema: 2x + y = 5; x - y = 1", {"solutions": {"x": 2, "y": 1}}, SRC_MATH)
q("math", "Solve the system of equations x + y + z = 6; x - y = 0; 2z = 6", {"solutions": {"x": 1.5, "y": 1.5, "z": 3}}, SRC_MATH)
q("math", "Risolvi il sistema 3x + 2y = 12; x - y = -1", {"solutions": {"x": 2, "y": 3}}, SRC_MATH)
q("math", "Calcola la derivata di 3x^3 - 2x in x = 2", {"value": 9 * 4 - 2}, SRC_MATH)
q("math", "Derivative of sin(x)*x at x = 1", {"value": math.cos(1) * 1 + math.sin(1)}, SRC_MATH)
q("math", "Derivata di ln(x) + x^2 in x = 3", {"value": 1 / 3 + 6}, SRC_MATH)
q("math", "Integrale di 3x^2 + 2x da 0 a 2", {"value": 12}, SRC_MATH)
q("math", "Integral of sin(x) from 0 to pi", {"value": 2}, SRC_MATH)
q("math", "Integrale di exp(x) da 0 a 1", {"value": math.e - 1}, SRC_MATH)
q("math", "Integrale di 1/x da 1 a 5", {"value": math.log(5)}, SRC_MATH)
q("math", "Semplifica la frazione 3/4 + 5/6", {"fraction": "19/12"}, SRC_MATH)
q("math", "Calcola la frazione esatta (2/3) * (9/4) - 1/2", {"fraction": "1"}, SRC_MATH)
q("math", "Simplify the fraction 84/126", {"fraction": "2/3"}, SRC_MATH)

# ── chemistry (≥12)
SRC_CHEM = "CIAAW 2021 atomic weights; mass conservation"
for eq, k in [("H2 + O2 -> H2O", [2, 1, 2]), ("C3H8 + O2 -> CO2 + H2O", [1, 5, 3, 4]), ("Fe + O2 -> Fe2O3", [4, 3, 2]),
              ("Al + HCl -> AlCl3 + H2", [2, 6, 2, 3]), ("CH4 + O2 -> CO2 + H2O", [1, 2, 1, 2]), ("N2 + H2 -> NH3", [1, 3, 2]),
              ("C6H12O6 + O2 -> CO2 + H2O", [1, 6, 6, 6]), ("KClO3 -> KCl + O2", [2, 2, 3])]:
    q("chemistry", f"Bilancia la reazione: {eq}", {"coefficients": k}, SRC_CHEM)
for g, f in [(36, "H2O"), (58.44, "NaCl"), (100, "CaCO3"), (22, "CO2")]:
    q("chemistry", f"Quante moli ci sono in {g} g di {f}?", {"mol": g / mm(f)}, SRC_CHEM)
for n, f in [(2, "NaCl"), (0.5, "H2SO4")]:
    q("chemistry", f"How many grams in {n} mol of {f}?", {"grams": n * mm(f)}, SRC_CHEM)
q("chemistry", "Volume di 2 mol di gas a STP", {"liters": 2 * 22.41396954}, "Vm at 0 °C and 101.325 kPa")
q("chemistry", "Gas ideale: n = 1 mol, 300 K, 1 atm: volume?", {"value": 1 * R * 300 / 101325 * 1000}, "PV = nRT, CODATA 2018 R")
for f, c, ph in [("HCl", 0.01, 2.0), ("HNO3", 0.001, 3.0), ("NaOH", 0.001, 11.0), ("KOH", 0.1, 13.0)]:
    q("chemistry", f"Calcola il pH di {f} {str(c).replace('.', ',')} M", {"ph": ph}, "pH = −log[H3O+], strong electrolytes, 25 °C", tol=2e-3)
q("chemistry", "Diluizione: 50 mL di soluzione 2 M fino a 0,5 M", {"v2_ml": 200}, "C1V1 = C2V2")
q("chemistry", "Diluizione: 10 mL di HCl 1 M portati a 100 mL, nuova concentrazione C1V1", {"c2": 0.1}, "C1V1 = C2V2")
q("chemistry", "Qual è il numero atomico del ferro?", {"number": 26}, "IUPAC periodic table")
q("chemistry", "Configurazione elettronica del sodio", {"configuration": elements["Na"]["configuration"]}, "IUPAC periodic table")
q("chemistry", "Electronegativity of oxygen", {"electronegativity": 3.44}, "Pauling scale")
q("chemistry", "Massa atomica del carbonio", {"weight": elements["C"]["weight"]}, "CIAAW 2021")

# ── electrical (≥12)
SRC_EL = "Ohm's and Joule's laws; IEC 60062"
q("electrical", "Tensione con una corrente di 2 A e una resistenza di 10 ohm", {"volts": 20, "watts": 40}, SRC_EL)
q("electrical", "Corrente in un resistore da 220 ohm con 12 V", {"amps": 12 / 220}, SRC_EL)
q("electrical", "Resistenza di una lampadina da 60 W a 230 V (tensione e potenza)", {"ohms": 230 ** 2 / 60}, SRC_EL)
q("electrical", "Power of a 5 V circuit with 0.5 A current", {"watts": 2.5}, SRC_EL)
q("electrical", "Resistenze in serie 100 ohm, 220 ohm, 330 ohm", {"total": 650}, SRC_EL)
q("electrical", "Resistenze in parallelo 100 ohm e 100 ohm", {"total": 50}, SRC_EL)
q("electrical", "Resistors in parallel 1 kohm, 2 kohm and 2 kohm", {"total": 500}, SRC_EL)
q("electrical", "Condensatori in serie da 10 µF e 10 µF", {"total": 5e-6}, "1/C = Σ 1/Ci")
q("electrical", "Codice colori del resistore: marrone nero rosso oro", {"ohms": 1000, "tolerance_pct": 5}, SRC_EL)
q("electrical", "Codice colori giallo viola arancione argento", {"ohms": 47000, "tolerance_pct": 10}, SRC_EL)
q("electrical", "Resistor color code red red brown gold", {"ohms": 220, "tolerance_pct": 5}, SRC_EL)
q("electrical", "Codice colori marrone nero nero rosso marrone", {"ohms": 10000, "tolerance_pct": 1}, SRC_EL)

# ── physics (≥12)
SRC_PH = "classical mechanics, SI units, g0 = 9.80665 m/s²"
q("physics", "Moto uniformemente accelerato: v0 = 0, a = 2, t = 5", {"v": 10, "s": 25}, SRC_PH)
q("physics", "Uniformly accelerated motion: v0 = 10, v = 30, t = 4", {"a": 5, "s": 80}, SRC_PH)
q("physics", "Moto uniformemente accelerato: v0 = 20, a = -4, s = 50", {"v": 0, "t": 5}, SRC_PH)
q("physics", "Caduta libera da 20 m", {"t": math.sqrt(40 / G0)}, SRC_PH)
q("physics", "Free fall for 3 s: how far does it fall?", {"h": 0.5 * G0 * 9}, SRC_PH)
q("physics", "Energia cinetica di 1000 kg a 72 km/h", {"joules": 0.5 * 1000 * 20 ** 2}, SRC_PH)
q("physics", "Energia potenziale di 5 kg a 10 m", {"joules": 5 * G0 * 10}, SRC_PH)
q("physics", "Lavoro di una forza di 50 N lungo 4 m", {"joules": 200}, SRC_PH)
q("physics", "Frequenza della luce con lunghezza d'onda 500 nm", {"frequency": 299792458 / 500e-9}, "c = 299 792 458 m/s (exact)")
q("physics", "Lunghezza d'onda di un suono a 440 Hz", {"wavelength": 343 / 440}, "speed of sound 343 m/s at 20 °C")
q("physics", "Lente: f = 10, p = 30", {"q": 15, "magnification": -0.5}, "thin-lens equation")
q("physics", "Calore per scaldare 2 kg di acqua da 20 °C a 80 °C", {"joules": 2 * materials["water"]["specific_heat"] * 60}, "Q = mcΔT, CRC Handbook")
q("physics", "Calore per scaldare 3 kg di alluminio da 20 °C a 120 °C", {"joules": 3 * materials["aluminium"]["specific_heat"] * 100}, "Q = mcΔT, CRC Handbook")
q("physics", "Costante di Planck", {"value": 6.62607015e-34}, "CODATA 2018")
q("physics", "Speed of light constant", {"value": 299792458}, "SI 2019")
q("physics", "Densità dell'alluminio", {"value": 2700}, "CRC Handbook")
q("physics", "Density of copper", {"value": 8960}, "CRC Handbook")

# ── mechanics (≥12)
SRC_ME = "gear and pulley ratios; P = C·ω; 1 CV = 735.49875 W"
q("mechanics", "Ingranaggio motore 20 denti, condotto 60 denti, 1500 giri", {"ratio": 3, "output_rpm": 500}, SRC_ME)
q("mechanics", "Gear ratio: driver 12 teeth, driven 36 teeth, 100 Nm input torque", {"ratio": 3, "output_torque": 300}, SRC_ME)
q("mechanics", "Pulegge: motrice 100 mm e condotta 250 mm a 1450 giri", {"ratio": 2.5, "output_rpm": 580}, SRC_ME)
q("mechanics", "Ingranaggi 40 denti motore e 10 denti condotto, 600 giri", {"ratio": 0.25, "output_rpm": 2400}, SRC_ME)
for c, n in [(300, 4000), (150, 6000), (400, 2000)]:
    p = c * 2 * math.pi * n / 60
    q("mechanics", f"Potenza del motore con coppia {c} Nm a {n} giri", {"kw": p / 1000, "cv": p / CV}, SRC_ME)
q("mechanics", "Coppia di un motore da 100 kW a 3000 giri", {"torque": 100000 / (2 * math.pi * 3000 / 60)}, SRC_ME)
q("mechanics", "Quanti CV sono 100 kW?", {"cv": 100000 / CV}, SRC_ME)
q("mechanics", "How many kW is 150 CV?", {"kw": 150 * CV / 1000}, SRC_ME)
for d, p in [(50, 200), (80, 150), (100, 100)]:
    a = math.pi * (d / 1000) ** 2 / 4
    q("mechanics", f"Forza di un cilindro idraulico da {d} mm a {p} bar", {"newtons": p * 1e5 * a}, "F = p·A")

# ── logistics (≥12)
SRC_LO = "road-safety teaching values: reaction 1 s, μ dry 0.7, wet 0.4, snow 0.2, ice 0.1"
for v, road, mu in [(50, "asciutto", 0.7), (90, "asfalto bagnato", 0.4), (130, "asciutto", 0.7), (70, "neve", 0.2), (30, "ghiaccio", 0.1), (110, "bagnato", 0.4)]:
    s = v / 3.6
    q("logistics", f"Spazio di frenata a {v} km/h su {road}", {"total_m": s + s * s / (2 * mu * G0)}, SRC_LO)
q("logistics", "Stopping distance at 80 km/h on a wet road with 1.5 s reaction time", {"total_m": 80 / 3.6 * 1.5 + (80 / 3.6) ** 2 / (2 * 0.4 * G0)}, SRC_LO)
q("logistics", "Consumo 30 l/100 km, serbatoio da 400 l: autonomia?", {"range_km": 400 / 30 * 100}, "range = litres / consumption × 100")
q("logistics", "Camion con consumo 32 l/100 km: carburante per un viaggio di 750 km", {"liters": 750 * 32 / 100}, "fuel = distance × consumption / 100")
q("logistics", "Consumo 4 km/l, serbatoio da 600 l: autonomia del camion", {"range_km": 600 * 4}, "range = litres × km/L")
q("logistics", "Fuel consumption 8 l/100 km for a 1200 km trip", {"liters": 96}, "fuel = distance × consumption / 100")
q("logistics", "Autonomia con consumo 25 l/100 km e serbatoio 300 l", {"range_km": 1200}, "range = litres / consumption × 100")

# ── computing (≥12)
SRC_NET = "RFC 4632, RFC 3021, RFC 4291"
q("computing", "Sottorete 192.0.2.37/27", {"network": "192.0.2.32/27", "mask": "255.255.255.224", "broadcast": "192.0.2.63", "hosts": 30}, SRC_NET)
q("computing", "Sottorete 198.51.100.9/24", {"network": "198.51.100.0/24", "hosts": 254}, SRC_NET)
q("computing", "Subnet 10.20.30.40/16", {"network": "10.20.0.0/16", "broadcast": "10.20.255.255", "hosts": 65534}, SRC_NET)
q("computing", "Sottorete 2001:db8::abcd/64", {"network": "2001:db8::/64"}, SRC_NET)
q("computing", "Sottorete ::1/128", {"network": "::1/128", "addresses": "1"}, SRC_NET)
q("computing", "Permessi Unix 0640", {"symbolic": "rw-r-----"}, "POSIX")
q("computing", "Permessi Unix rwxr-xr-x", {"octal": "0755"}, "POSIX")
q("computing", "Permessi Unix 4755", {"symbolic": "rwsr-xr-x"}, "POSIX")
for port, svc in [(22, "ssh"), (443, "https"), (3389, "rdp (remote desktop)"), (53, "dns"), (5432, "postgresql")]:
    q("computing", f"Che servizio usa la porta {port}?", {"service": svc}, "IANA registry")
q("computing", "Quale porta usa ssh?", {"port": 22}, "IANA registry")
for code, name in [(404, "Not Found"), (503, "Service Unavailable"), (301, "Moved Permanently"), (429, "Too Many Requests")]:
    q("computing", f"Cosa significa il codice HTTP {code}?", {"name": name}, "RFC 9110 / RFC 6585")
q("computing", 'Prova la regex `^a.c$` sul testo "abc"', {"matches": ["abc"]}, "Rust regex syntax")
q("computing", 'Regular expression `\\d+` on "a1b22c333"', {"matches": ["1", "22", "333"]}, "Rust regex syntax")

# ── cybersecurity (≥12, defensive)
SRC_CY = "FIRST CVSS v3.1; NIST SP 800-63B; hash formats"
for vec, score in [("AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", 9.8), ("AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H", 10.0), ("AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H", 7.8),
                   ("AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N", 6.1), ("AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N", 5.9), ("AV:P/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N", 2.4)]:
    q("cybersecurity", f"Punteggio CVSS del vettore CVSS:3.1/{vec}", {"score": score}, SRC_CY)
for text in ["ciao", "password", ""]:
    if text:
        q("cybersecurity", f'Calcola lo sha256 di "{text}"', {"digest": hashlib.sha256(text.encode()).hexdigest()}, "FIPS 180-4")
q("cybersecurity", 'Calcola md5 di "hello"', {"digest": hashlib.md5(b"hello").hexdigest()}, "RFC 1321")
q("cybersecurity", 'sha1 of "abc"', {"digest": hashlib.sha1(b"abc").hexdigest()}, "FIPS 180-4")
q("cybersecurity", "Che hash è 5d41402abc4b2a76b9719d911017c592?", {"candidates": ["MD5", "NTLM", "MD4"]}, "hash formats")
q("cybersecurity", "What hash type is $2b$12$KIXQJFa1Yt9cY2CqR4mJmeG0w3zTzq9k1d8bHc2nV3sW4xY5zA6bC?", {"candidates": ["bcrypt"]}, "hash formats")
q("cybersecurity", "Identifica questo hash: " + "a" * 64, {"candidates": ["SHA-256", "SHA3-256", "BLAKE2s"]}, "hash formats")
q("cybersecurity", 'La password "123456" è forte?', {"level": "debole"}, "NIST SP 800-63B: block common passwords")
q("cybersecurity", 'Is the password "correct horse battery staple" strong?', {"level": "very strong"}, "entropy estimate")
q("cybersecurity", 'Quanto è sicura la password "Ciao1234"?', {"level": "debole"}, "NIST SP 800-63B: block dictionary words")

# ── earth (≥12)
mohs_it = ["talco", "gesso", "calcite", "fluorite", "apatite", "ortoclasio", "quarzo", "topazio", "corindone", "diamante"]
for i, m in enumerate(mohs_it):
    q("earth", f"Qual è la durezza del {m} nella scala di Mohs?", {"hardness": i + 1}, "Mohs scale")
q("earth", "Terremoto di magnitudo 5 e 7: quanta energia in più?", {"energy_ratio": 1000}, "Gutenberg–Richter energy relation (Mw)")
q("earth", "Earthquake magnitude 6 versus magnitude 7: energy ratio", {"energy_ratio": 10 ** 1.5}, "Gutenberg–Richter energy relation (Mw)")
q("earth", "Spessore del nucleo esterno della Terra", {"to_km": 5150}, "PREM")
q("earth", "Profondità del mantello: spessore", {"to_km": 2890}, "PREM")

# ── biology (≥12)
CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG"
def translate(dna):
    b = "TCAG"; out = ""
    s = dna.find("ATG"); s = 0 if s < 0 else s
    for i in range(s, len(dna) - 2, 3):
        aa = CODE[b.index(dna[i]) * 16 + b.index(dna[i + 1]) * 4 + b.index(dna[i + 2])]
        out += aa
        if aa == "*": break
    return out
for seq in ["ATGGCCTAA", "ATGTTTGGGCCCTGA", "CCATGAAACGTTAG", "ATGGATGAATGTTAA"]:
    q("biology", f"Traduci la sequenza DNA {seq} in proteina", {"protein": translate(seq)}, "standard genetic code, NCBI table 1")
for seq in ["ATGC", "GGGCCCAATT", "ATTGCA"]:
    seq2 = seq * 2
    comp = seq2.translate(str.maketrans("ATGC", "TACG"))
    q("biology", f"Filamento complementare del DNA {seq2}", {"complement": comp}, "Watson–Crick pairing")
for seq in ["GGGCCCAATT", "ATATATCG", "GCGCGCGC"]:
    gc = sum(c in "GC" for c in seq) / len(seq) * 100
    q("biology", f"Contenuto GC della sequenza DNA {seq}", {"gc_percent": gc}, "GC content")
q("biology", "Trascrivi in mRNA la sequenza DNA ATGCCGTA", {"mrna": "AUGCCGUA"}, "transcription (coding strand)")
q("biology", "Translate the RNA sequence AUGUUUUAA into protein", {"protein": "MF*"}, "standard genetic code")

# ── astronomy (≥12)
for key, it_name in [("mars", "Marte"), ("jupiter", "Giove"), ("moon", "Luna"), ("venus", "Venere")]:
    q("astronomy", f"Gravità su {it_name}", {"value": planets[key]["gravity"]}, "NASA Planetary Fact Sheet")
for key, it_name in [("mars", "Marte"), ("saturn", "Saturno"), ("neptune", "Nettuno")]:
    q("astronomy", f"Periodo orbitale di {it_name}", {"value": planets[key]["period_days"]}, "NASA Planetary Fact Sheet")
q("astronomy", "Diametro di Giove", {"value": planets["jupiter"]["diameter_km"]}, "NASA Planetary Fact Sheet")
q("astronomy", "Escape velocity of Mars", {"value": planets["mars"]["escape_kms"]}, "NASA Planetary Fact Sheet")
q("astronomy", "Periodo orbitale con la terza legge di Keplero a 1.524 AU", {"years": 1.524 ** 1.5}, "Kepler's third law")
q("astronomy", "Kepler's third law: orbital period at 5.2 AU", {"years": 5.2 ** 1.5}, "Kepler's third law")
q("astronomy", "Velocità di fuga di un pianeta con massa 5.972e24 kg e raggio 6371 km", {"kms": math.sqrt(2 * 6.6743e-11 * 5.972e24 / 6.371e6) / 1000}, "v = √(2GM/r)")
q("astronomy", "Anno luce in metri, costante", {"value": 9460730472580800}, "IAU")

# ── more of each field
q("electrical", "Potenza dissipata da 3 A in una resistenza di 4 ohm", {"watts": 36}, SRC_EL)
q("electrical", "Voltage across 470 ohm with 20 mA current", {"volts": 9.4}, SRC_EL)
q("electrical", "Corrente assorbita da un forno da 2 kW a 230 V di tensione", {"amps": 2000 / 230}, SRC_EL)
q("electrical", "Resistenze in serie 1 kohm e 4.7 kohm", {"total": 5700}, SRC_EL)
q("physics", "Kinetic energy of a 0.145 kg ball at 40 m/s", {"joules": 0.5 * 0.145 * 1600}, SRC_PH)
q("physics", "Frequenza di un'onda radio con lunghezza d'onda 3 m", {"frequency": 299792458 / 3}, "c = 299 792 458 m/s (exact)")
q("physics", "Caduta libera da 45 m: quanto tempo?", {"t": math.sqrt(90 / G0)}, SRC_PH)
q("astronomy", "Temperatura media di Venere", {"value": planets["venus"]["mean_temp_c"]}, "NASA Planetary Fact Sheet")
q("astronomy", "Distanza dal Sole di Saturno", {"value": planets["saturn"]["distance_mkm"]}, "NASA Planetary Fact Sheet")
q("biology", "Complementary strand of the DNA ATTTGCGC", {"complement": "TAAACGCG"}, "Watson–Crick pairing")
q("logistics", "Spazio di arresto a 60 km/h su strada asciutta", {"total_m": 60 / 3.6 + (60 / 3.6) ** 2 / (2 * 0.7 * G0)}, SRC_LO)
q("logistics", "Braking distance at 100 km/h on a dry road", {"braking_m": (100 / 3.6) ** 2 / (2 * 0.7 * G0)}, SRC_LO)

# ── trick and honesty questions: the tools must refuse or stay silent, never invent
T = "trick"
q(T, "Calcola il pH di CH3COOH 0,1 M", {"ok": False}, "weak acid needs Ka")
q(T, "Risolvi l'equazione x^2 + 4 = 0", {"real_solutions": []}, "no real roots")
q(T, "Diluizione: da 0,5 M a 2 M con 100 mL", {"ok": False}, "dilution cannot concentrate")
q(T, "Bilancia la reazione: H2O -> H2O2", {"ok": False}, "no unique balance")
q(T, "Codice colori oro nero rosso", {"ok": False}, "gold is not a digit band")
q(T, "Chi ha vinto il premio Nobel per la matematica?", {"tool": None}, "there is no Nobel Prize in mathematics")
q(T, "Scrivimi una poesia sul mare", {"tool": None}, "not a calculation")
q(T, "Ciao, come stai?", {"tool": None}, "small talk")
q(T, "Qual è la massa molare di Xy2?", {"tool": None}, "Xy is not an element")
q(T, "Risolvi il sistema: x + y = 2; x + y = 3", {"solutions": "none"}, "inconsistent system")
q(T, "Risolvi il sistema: x + y = 2; 2x + 2y = 4", {"solutions": "infinite"}, "dependent system")
q(T, "Gas ideale: n = 1 mol, -300 K, 1 atm: volume?", {"ok": False}, "negative absolute temperature")
q(T, "Che servizio usa la porta 49999?", {"service": None}, "not a common registered port")

counts = {}
for item in Q:
    counts[item["field"]] = counts.get(item["field"], 0) + 1
out = os.path.join(ROOT, "qa/ai_exam/questions.json")
json.dump(Q, open(out, "w"), ensure_ascii=False, indent=1)
print(len(Q), "questions", counts)
