//! When a question comes back: FSRS-6, the open method (MIT, Open Spaced Repetition) that Anki uses too, with its
//! published numbers. How well something is remembered fades with the days; it is asked again when nine times in ten
//! you would still know it.

const W: [f64; 21] = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658,
    0.1542,
];

/// How long it lasts (days until nine in ten) and how hard it is (1 to 10).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Memory {
    pub lasts: f64,
    pub hard: f64,
}

fn factor() -> f64 {
    0.9f64.powf(-1.0 / W[20]) - 1.0
}
fn first_hard(grade: u8) -> f64 {
    W[4] - (W[5] * f64::from(grade - 1)).exp() + 1.0
}

impl Memory {
    /// The chance, 0 to 1, that it is still known after so many days.
    pub fn known(&self, days: f64) -> f64 {
        (1.0 + factor() * days.max(0.0) / self.lasts).powf(-W[20])
    }
    /// After how many days the chance has come down to `keep`: a day at least, a year at most.
    pub fn wait(&self, keep: f64) -> i64 {
        (self.lasts / factor() * (keep.powf(-1.0 / W[20]) - 1.0)).round().clamp(1.0, 365.0) as i64
    }
}

/// One answer: 1 not known, 2 with effort, 3 known, 4 at once. `days` since the last time, whole ones.
pub fn after(before: Option<Memory>, grade: u8, days: i64) -> Memory {
    let grade = grade.clamp(1, 4);
    let g = f64::from(grade);
    let Some(m) = before else {
        return Memory { lasts: W[usize::from(grade) - 1], hard: first_hard(grade).clamp(1.0, 10.0) };
    };
    let lasts = if days < 1 {
        let more = (W[17] * (g - 3.0 + W[18])).exp() * m.lasts.powf(-W[19]);
        m.lasts * if grade >= 2 { more.max(1.0) } else { more }
    } else {
        let r = m.known(days as f64);
        if grade == 1 {
            let long = W[11] * m.hard.powf(-W[12]) * ((m.lasts + 1.0).powf(W[13]) - 1.0) * ((1.0 - r) * W[14]).exp();
            long.min(m.lasts / (W[17] * W[18]).exp())
        } else {
            let turn = if grade == 2 { W[15] } else if grade == 4 { W[16] } else { 1.0 };
            m.lasts * (1.0 + W[8].exp() * (11.0 - m.hard) * m.lasts.powf(-W[9]) * (((1.0 - r) * W[10]).exp() - 1.0) * turn)
        }
    };
    let moved = m.hard + (10.0 - m.hard) * -(W[6] * (g - 3.0)) / 9.0;
    Memory { lasts: lasts.max(0.001), hard: (W[7] * first_hard(4) + (1.0 - W[7]) * moved).clamp(1.0, 10.0) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same answers given to py-fsrs 6.3.4, the reference of who made the method.
    #[test]
    fn the_same_as_the_reference() {
        let rows: Vec<Vec<f64>> = serde_json::from_str(include_str!("reference.json")).unwrap();
        let (mut m, mut run) = (None, -1.0);
        for r in &rows {
            if r[0] != run {
                (m, run) = (None, r[0]);
            }
            let now = after(m, r[1] as u8, r[2] as i64);
            assert!((now.lasts - r[3]).abs() / r[3] < 1e-9 && (now.hard - r[4]).abs() < 1e-9, "{r:?} gave {now:?}");
            assert_eq!(now.wait(0.9), r[5] as i64, "{r:?}");
            m = Some(now);
        }
        assert!(rows.len() > 200);
    }

    #[test]
    fn it_behaves() {
        let good = after(None, 3, 0);
        assert_eq!(good.wait(0.9), 2);
        assert!((good.known(good.lasts) - 0.9).abs() < 1e-9 && good.known(0.0) == 1.0);
        let known = after(Some(good), 3, 2);
        assert!(known.wait(0.9) > 7, "{known:?}");
        assert!(after(Some(known), 1, known.wait(0.9)).wait(0.9) <= 2);
        // Closer to a test more of it has to stay: shorter pauses.
        assert!(known.wait(0.95) < known.wait(0.9));
        assert!((1..=365).contains(&Memory { lasts: 1e9, hard: 1.0 }.wait(0.9)));
    }
}
