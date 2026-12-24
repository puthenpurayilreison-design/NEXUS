//! Private Vault: are my passwords in the list of known leaks? Asked for by hand, never by itself. Have I Been Pwned is told the first five letters of
//! the SHA-1 fingerprint of each password and answers with some hundred endings; the comparison happens here. The password never leaves.
use super::{Leak, VaultManager, invalid};
use crate::error::{NexusError, NexusResult};
use chrono::Utc;
use futures_util::StreamExt;
use rusqlite::params;
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::time::Duration;
use zeroize::Zeroizing;

#[derive(Debug, Clone, Default, Serialize)]
pub struct Look {
    pub running: bool,
    pub total: usize,
    pub done: usize,
    /// Entries whose password was found.
    pub found: usize,
    pub error: Option<String>,
    /// When the last whole look ended.
    pub at: Option<String>,
    #[serde(skip)]
    stop: bool,
}

fn server() -> String {
    // Only a program built for tests listens to this.
    #[cfg(debug_assertions)]
    if let Ok(v) = std::env::var("NEXUS_LEAK_API") {
        return v;
    }
    "https://api.pwnedpasswords.com".into()
}
fn fingerprint(password: &str) -> String {
    Sha1::digest(password.as_bytes()).iter().map(|b| format!("{b:02X}")).collect()
}
/// The answer has one ending in each line, "0018A45C4D1DEF81644B54AB7F969B88D65:10"; with 0 it was only added to hide how long the list is.
fn times(answer: &str, ending: &str) -> u64 {
    answer.lines().filter_map(|l| l.trim().split_once(':')).find(|(e, _)| e.eq_ignore_ascii_case(ending)).and_then(|(_, n)| n.trim().parse().ok()).unwrap_or(0)
}

impl VaultManager {
    pub fn leaks_now(&self) -> Look {
        self.leaks.lock().map(|l| l.clone()).unwrap_or_default()
    }
    pub fn leaks_stop(&self) -> Look {
        if let Ok(mut l) = self.leaks.lock() {
            l.stop = true;
        }
        self.leaks_now()
    }

    /// Starts to look; the page follows with `leaks_now`.
    pub fn leaks_start(&self) -> NexusResult<Look> {
        let mut by: HashMap<String, Vec<String>> = HashMap::new();
        for (id, d) in self.with_active_dek(|dek| self.open_all(dek))? {
            if !d.password.is_empty() && d.credential_type != "access_key" {
                by.entry(fingerprint(&d.password)).or_default().push(id);
            }
        }
        if by.is_empty() {
            return Err(invalid("There are no passwords to look for yet."));
        }
        {
            let mut l = self.leaks.lock().map_err(|_| NexusError::Internal("The look for leaks is stuck.".into()))?;
            if l.running {
                return Ok(l.clone());
            }
            *l = Look { running: true, total: by.len(), at: l.at.take(), ..Look::default() };
        }
        let me = self.clone();
        tokio::spawn(async move {
            let end = me.leaks_look(by).await;
            if let Ok(mut l) = me.leaks.lock() {
                l.running = false;
                match end {
                    Ok(true) => l.at = Some(Utc::now().to_rfc3339()),
                    Ok(false) => {}
                    Err(e) => l.error = Some(match e { NexusError::VaultLocked => "The vault locked itself meanwhile.".into(), e => e.to_string() }),
                }
            }
        });
        Ok(self.leaks_now())
    }

    async fn leaks_look(&self, by: HashMap<String, Vec<String>>) -> NexusResult<bool> {
        let no = |e: reqwest::Error| NexusError::Network(crate::error::net(&e));
        let client = crate::http().user_agent(concat!("NEXUS/", env!("CARGO_PKG_VERSION"))).timeout(Duration::from_secs(15)).build().map_err(no)?;
        let base = server();
        let mut asked = futures_util::stream::iter(by.into_iter().map(|(print, ids)| {
            let (client, url) = (client.clone(), format!("{base}/range/{}", &print[..5]));
            async move {
                // Once more after a moment, when the line stumbled or the service is busy.
                for again in [true, false] {
                    match client.get(&url).header("Add-Padding", "true").send().await {
                        Ok(r) if r.status().is_success() => return Ok((times(&r.text().await.map_err(no)?, &print[5..]), print, ids)),
                        Ok(r) if !again => return Err(NexusError::Network(format!("Have I Been Pwned answered {}. Try again later.", r.status().as_u16()))),
                        Err(e) if !again => return Err(no(e)),
                        _ => tokio::time::sleep(Duration::from_millis(1200)).await,
                    }
                }
                unreachable!("the second answer is always returned")
            }
        }))
        .buffer_unordered(4);
        while let Some(one) = asked.next().await {
            let (n, print, ids) = one?;
            // Written at once: what was found stays also when the rest is stopped.
            let found = self.leaks_note(&ids, &print, n)?;
            let mut l = self.leaks.lock().map_err(|_| NexusError::Internal("The look for leaks is stuck.".into()))?;
            l.done += 1;
            l.found += found;
            if l.stop {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Notes the answer in the entries that still have that password. Their date of change stays: nobody changed them.
    fn leaks_note(&self, ids: &[String], print: &str, n: u64) -> NexusResult<usize> {
        self.with_dek_quietly(|dek| {
            let mut found = 0;
            for id in ids {
                let Some((mut d, _)) = self.open_one(dek, id)? else { continue };
                if fingerprint(&d.password) != print {
                    continue;
                }
                d.leaked = Some(Leak { times: n, at: Utc::now().to_rfc3339() });
                self.reseal(dek, id, &d)?;
                found += usize::from(n > 0);
            }
            Ok(found)
        })
    }

    /// The same entry, sealed again with something more in it.
    fn reseal(&self, dek: &[u8; 32], id: &str, d: &super::VaultSecretPayload) -> NexusResult<()> {
        let plain = Zeroizing::new(serde_json::to_vec(d)?);
        self.db.with_conn(|c| {
            let cat: String = c.query_row("SELECT category FROM vault_items WHERE id = ?1", params![id], |r| r.get(0))?;
            let (ct, nonce) = Self::encrypt_aead(dek, &plain, format!("nexus-vault-item-v1:{id}:{cat}").as_bytes())?;
            c.execute("UPDATE vault_items SET ciphertext_b64 = ?2, nonce_b64 = ?3 WHERE id = ?1", params![id, base64::Engine::encode(&base64::engine::general_purpose::STANDARD, ct), base64::Engine::encode(&base64::engine::general_purpose::STANDARD, nonce)])?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{entry, test_vault};
    use super::*;

    #[test]
    fn the_answer_is_read() {
        assert_eq!(fingerprint("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
        let a = "1D2DA4053E34E76F6576ED1DA63134B5E2A:2\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\n1E5B0000000000000000000000000000000:0\r\n";
        assert_eq!((times(a, "1E4C9B93F3F0682250B6CF8331B7EE68FD8"), times(a, "1E5B0000000000000000000000000000000"), times(a, "nothing"), times("", "x")), (9_545_824, 0, 0, 0));
    }

    #[test]
    fn what_was_found_stays_with_the_password_and_goes_with_it() {
        let (_d, v) = test_vault(15);
        v.initialize("Una-frase-lunga-1").unwrap();
        let a = v.upsert_item(entry("Posta", "https://posta.example", "anna", "password")).unwrap();
        let b = v.upsert_item(entry("Forum", "https://forum.example", "anna", "un'altra-9")).unwrap();
        let before = v.list_items(None, None, None, false).unwrap().iter().find(|i| i.id == a.id).unwrap().updated_at.clone();
        assert_eq!(v.leaks_note(&[a.id.clone(), b.id.clone()], &fingerprint("password"), 7).unwrap(), 1);
        let one = |id: &str| v.list_items(None, None, None, false).unwrap().into_iter().find(|i| i.id == id).unwrap();
        assert_eq!((one(&a.id).data.leaked.unwrap().times, one(&b.id).data.leaked, one(&a.id).updated_at), (7, None, before));
        // A new name leaves it, a new password takes it away.
        let mut same = entry("Posta nuova", "https://posta.example", "anna", "password");
        same.id = Some(a.id.clone());
        assert_eq!(v.upsert_item(same.clone()).unwrap().data.leaked.unwrap().times, 7);
        same.data.password = "adesso-diversa-4".into();
        assert!(v.upsert_item(same).unwrap().data.leaked.is_none());
    }
}
