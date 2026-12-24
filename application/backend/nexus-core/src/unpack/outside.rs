//! What NEXUS does not read itself (RAR, ISO, CAB, archives cut into pieces, kinds nobody meets any more) through a program the
//! computer has: 7-Zip or WinRAR when somebody installed them, else the tar that Windows brings since 2018, which knows no
//! passwords. Each is started by its whole path, never from PATH, where any program can put a "7z.exe".

use super::*;
use std::process::{Command, Stdio};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum How {
    Seven,
    UnRar,
    Tar,
}
#[derive(Debug, Clone)]
pub struct Helper {
    path: PathBuf,
    how: How,
}

const MISSING: &str = "Another piece of this archive is missing. Put all of them into one folder.";
fn is_missing(e: &NexusError) -> bool {
    matches!(e, NexusError::Conversion(m) if m == MISSING)
}

pub fn system_tar() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        Some(root.join("System32").join("tar.exe")).filter(|p| p.is_file())
    }
    #[cfg(not(windows))]
    {
        Some(PathBuf::from("/usr/bin/bsdtar")).filter(|p| p.is_file())
    }
}
/// Under "Program Files", where only an administrator can put something.
fn installed(windows: &str, linux: &str) -> Option<PathBuf> {
    if cfg!(windows) {
        ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"].into_iter().filter_map(std::env::var_os).map(|d| PathBuf::from(d).join(windows)).find(|p| p.is_file())
    } else {
        Some(PathBuf::from(linux)).filter(|p| p.is_file())
    }
}
fn helpers(kind: Kind) -> Vec<Helper> {
    let seven = installed(r"7-Zip\7z.exe", "/usr/bin/7z").map(|path| Helper { path, how: How::Seven });
    let rar = installed(r"WinRAR\UnRAR.exe", "/usr/bin/unrar").map(|path| Helper { path, how: How::UnRar }).filter(|_| kind == Kind::Rar);
    let tar = system_tar().map(|path| Helper { path, how: How::Tar }).filter(|_| matches!(kind, Kind::Rar | Kind::Iso | Kind::Cab));
    [seven, rar, tar].into_iter().flatten().collect()
}

/// The first program that opens it, with the list.
pub fn list(path: &Path, kind: Kind, password: &str) -> NexusResult<(Listed, Helper)> {
    let mut why: Option<NexusError> = None;
    for h in helpers(kind) {
        match h.list(path, kind, password) {
            Ok(l) => return Ok((l, h)),
            // Who asks for a password can open it with one: nobody after it can do better.
            Err(e) if wants_password(&e) => return Err(e),
            Err(e) => why = why.or(Some(e)),
        }
    }
    Err(why.unwrap_or_else(|| match kind {
        Kind::Rar | Kind::Iso | Kind::Cab => no(&format!("To open a {} NEXUS needs Windows 11, 7-Zip or WinRAR.", kind.label())),
        _ => ruined(kind),
    }))
}

/// Who is asked for what.
#[derive(Clone, Copy)]
pub struct Ask<'a> {
    pub path: &'a Path,
    pub name: &'a str,
    pub kind: Kind,
    pub picks: &'a [String],
    pub password: &'a str,
    pub mark: Option<&'a [u8]>,
}

/// Where one program leaves something out the next one may know better: the best of them stays.
pub fn take(first: Helper, l: Listed, ask: &Ask, to: &Path, m: &mut Meter) -> NexusResult<Taken> {
    let mut best: Option<(Taken, PathBuf)> = None;
    let mut why: Option<NexusError> = None;
    let others = helpers(ask.kind).into_iter().filter(|h| h.how != first.how && (ask.picks.is_empty() || h.picks())).collect::<Vec<_>>();
    for (i, h) in std::iter::once(first).chain(others).enumerate() {
        let again;
        let l = if i == 0 {
            &l
        } else {
            let Ok(o) = h.list(ask.path, ask.kind, ask.password) else { continue };
            safe_names(&o)?;
            again = o;
            &again
        };
        let at = to.join(format!(".nexus-{i}"));
        std::fs::create_dir_all(&at)?;
        match h.go(ask, l, &at, m) {
            Ok(t) if t.short.is_none() => {
                best = Some((t, at));
                break;
            }
            Ok(t) if best.as_ref().is_none_or(|(b, _)| t.files > b.files) => best = Some((t, at)),
            Ok(_) => {}
            Err(e) if wants_password(&e) || is_missing(&e) || matches!(e, NexusError::Cancelled | NexusError::Io(_)) => return Err(e),
            Err(e) => why = why.or(Some(e)),
        }
    }
    let Some((t, at)) = best else { return Err(why.unwrap_or_else(|| ruined(ask.kind))) };
    for e in std::fs::read_dir(&at)?.flatten() {
        std::fs::rename(e.path(), to.join(e.file_name()))?;
    }
    for e in std::fs::read_dir(to)?.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(".nexus-")) {
        let _ = std::fs::remove_dir_all(e.path());
    }
    Ok(t)
}

impl Helper {
    pub fn picks(&self) -> bool {
        self.how != How::Tar
    }
    fn command(&self, words: &[&str]) -> Command {
        let mut c = crate::std_cmd_no_window(&self.path);
        c.args(words).env("LC_ALL", "C.UTF-8").stdin(Stdio::null());
        c
    }
    /// The password is one of its words: the other programs of this person could read it there while it runs. These programs
    /// have no other way to be told without a window.
    fn word(&self, password: &str) -> String {
        match self.how {
            How::Seven => format!("-p{password}"),
            How::UnRar if password.is_empty() => "-p-".into(),
            How::UnRar => format!("-p{password}"),
            How::Tar => String::new(),
        }
    }

    fn list(&self, path: &Path, kind: Kind, password: &str) -> NexusResult<Listed> {
        let word = self.word(password);
        let mut c = match self.how {
            How::Seven => self.command(&["l", "-slt", "-ba", "-sccUTF-8", &word, "--"]),
            How::UnRar => self.command(&["lt", "-c-", "-scFR", &word, "--"]),
            How::Tar => self.command(&["-tvf"]),
        };
        let r = c.arg(path).output()?;
        let (text, err) = (String::from_utf8_lossy(&r.stdout), String::from_utf8_lossy(&r.stderr));
        let mut l = Listed { known: true, cut: !r.status.success(), ..Default::default() };
        match self.how {
            How::Tar => from_tar(&text, &mut l),
            _ => from_words(&text, &mut l),
        }
        if l.all.is_empty() && (!r.status.success() || self.how != How::Tar) {
            return Err(self.said(kind, &format!("{err}\n{text}"), password));
        }
        // It read some names and then gave up: another program may know the rest.
        if l.cut && self.how == How::Tar && self.said(kind, &err, password).said().contains("way") {
            return Err(self.said(kind, &err, password));
        }
        Ok(l)
    }

    /// What the program says, in the words of NEXUS.
    fn said(&self, kind: Kind, text: &str, password: &str) -> NexusError {
        let t = text.to_lowercase();
        let has = |w: &[&str]| w.iter().any(|x| t.contains(x));
        if has(&["volume"]) {
            return no(MISSING);
        }
        if has(&["password", "encrypt", "passphrase"]) {
            return match self.how {
                How::Tar => no(&format!("This {} is protected with a password. With 7-Zip or WinRAR on this computer NEXUS can open it.", kind.label())),
                _ => no(if password.is_empty() { LOCKED } else { WRONG }),
            };
        }
        if has(&["unsupported", "not supported", "unavailable", "header crc"]) && self.how == How::Tar {
            return no(&format!("This {} was packed in a way Windows cannot open. With 7-Zip or WinRAR on this computer NEXUS can.", kind.label()));
        }
        ruined(kind)
    }

    /// The smallest locked file is tested.
    pub fn right(&self, path: &Path, l: &Listed, password: &str) -> bool {
        let Some(o) = l.all.iter().filter(|o| !o.folder && o.size > 0).min_by_key(|o| o.size) else { return true };
        let word = self.word(password);
        let mut c = match self.how {
            How::Seven => self.command(&["t", "-y", "-bd", "-spd", "-sccUTF-8", &word, "--"]),
            How::UnRar => self.command(&["t", "-y", "-c-", &word, "--"]),
            How::Tar => return false,
        };
        c.arg(path).arg(own(&o.name)).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
    }

    /// Into the folder `to`, which is empty.
    fn go(&self, ask: &Ask, l: &Listed, to: &Path, m: &mut Meter) -> NexusResult<Taken> {
        let Ask { path, name, kind, picks, password, mark } = *ask;
        let wanted = |n: &str| picks.is_empty() || picks.iter().any(|p| p == n || (p.ends_with('/') && n.starts_with(p.as_str())));
        let of: Vec<&One> = l.all.iter().filter(|o| !o.folder && wanted(&o.name)).collect();
        if of.is_empty() && !picks.is_empty() {
            return Err(no("What you chose is not in this archive any more."));
        }
        m.total = of.iter().fold(0u64, |n, o| n.saturating_add(o.size));
        crate::disk::room_for(to, m.total)?;
        // The chosen names go into a file: a command has no room for thousands of them.
        let list = tempfile::Builder::new().prefix("nexus_names_").suffix(".txt").tempfile()?.into_temp_path();
        let word = self.word(password);
        let mut c = match self.how {
            How::Seven => self.command(&["x", "-y", "-bd", "-bso0", "-aou", "-sccUTF-8", "-scsUTF-8", "-spd", &word]),
            How::UnRar => self.command(&["x", "-y", "-or", "-ol-", "-c-", "-idq", "-scFR", "-scFL", &word]),
            How::Tar => self.command(&["-xf"]),
        };
        if !picks.is_empty() {
            std::fs::write(&list, of.iter().map(|o| own(&o.name)).collect::<Vec<_>>().join("\n"))?;
        }
        match self.how {
            How::Seven => {
                let mut dir = std::ffi::OsString::from("-o");
                dir.push(to);
                c.arg(dir);
                if !picks.is_empty() {
                    let mut names = std::ffi::OsString::from("-i@");
                    names.push(&*list);
                    c.arg(names);
                }
                c.arg("--").arg(path);
            }
            How::UnRar => {
                if !picks.is_empty() {
                    let mut names = std::ffi::OsString::from("-n@");
                    names.push(&*list);
                    c.arg(names);
                }
                // A slash at the end says that it is a folder.
                c.arg("--").arg(path).arg(to.join(""));
            }
            // Without -P it refuses names that leave the folder.
            How::Tar => {
                c.arg(path).arg("-C").arg(to);
            }
        }
        let mut child = c.stdout(Stdio::null()).stderr(Stdio::piped()).spawn()?;
        let mut err = child.stderr.take().expect("piped");
        let said = std::thread::spawn(move || {
            let mut s = Vec::new();
            let _ = (&mut err).take(64 * 1024).read_to_end(&mut s);
            let _ = std::io::copy(&mut err, &mut std::io::sink());
            String::from_utf8_lossy(&s).into_owned()
        });
        let guard = crate::disk::Guard::new(to);
        let ended = loop {
            if (m.cancelled)() || guard.full() {
                let _ = child.kill();
                let _ = child.wait();
                return guard.instead(Err(NexusError::Cancelled));
            }
            if let Some(s) = child.try_wait()? {
                break s;
            }
            m.done = weigh(to).1.max(m.done);
            m.add(0);
            std::thread::sleep(Duration::from_millis(250));
        };
        let said = said.join().unwrap_or_default();
        let gone = without_links(to)?;
        let mut out = Taken { links: if picks.is_empty() { l.links.max(gone) } else { gone }, ..Default::default() };
        (out.files, out.bytes) = weigh(to);
        let less = of.len().saturating_sub(out.files);
        // A link it refused is no damage.
        let hurt = l.cut || !ended.success() && !(less == 0 && said.lines().filter(|x| !x.trim().is_empty()).all(|x| x.to_lowercase().contains("link")) && !said.trim().is_empty());
        if hurt || less > 0 {
            let e = self.said(kind, &said, password);
            // Of a locked file with the wrong word something is written, and it is rubbish; the last file before a missing piece, too.
            if out.files == 0 || wants_password(&e) || is_missing(&e) {
                return Err(if wants_password(&e) || is_missing(&e) { e } else { cut_up(name).unwrap_or(e) });
            }
            out.short = Some(match less {
                0 => "The archive is damaged: look at them before you throw it away".into(),
                n => format!("{n} more could not be taken out"),
            });
        }
        if mark.is_some() {
            let mut all = Vec::new();
            crate::archives::list(to, to, &mut all)?;
            all.iter().filter(|e| !e.2).for_each(|e| settle(&e.0, None, mark));
        }
        if !picks.is_empty() {
            closer(to, shared(picks))?;
        }
        Ok(out)
    }
}

/// The name as the program wrote it.
fn own(name: &str) -> String {
    if cfg!(windows) { name.replace('/', "\\") } else { name.into() }
}

/// A link can point at any file of this computer, and a junction at any folder.
fn without_links(dir: &Path) -> NexusResult<usize> {
    let mut n = 0;
    for e in std::fs::read_dir(dir)?.flatten() {
        let p = e.path();
        let kind = std::fs::symlink_metadata(&p)?.file_type();
        if kind.is_symlink() || !(kind.is_file() || kind.is_dir()) {
            n += 1;
            let _ = std::fs::remove_file(&p).or_else(|_| std::fs::remove_dir(&p));
        } else if kind.is_dir() {
            n += without_links(&p)?;
        }
    }
    Ok(n)
}

/// 7-Zip ("Path = a.txt") and UnRAR ("        Name: a.txt") tell one thing in each line.
fn from_words(text: &str, l: &mut Listed) {
    struct Now {
        one: One,
        link: bool,
    }
    let mut now: Option<Now> = None;
    let put = |now: &mut Option<Now>, l: &mut Listed| {
        if let Some(n) = now.take() {
            if n.link { l.links += 1 } else { l.all.push(n.one) }
        }
    };
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        let Some((key, value)) = line.split_once(" = ").or_else(|| line.strip_suffix(" =").map(|k| (k, ""))).or_else(|| line.trim_start().split_once(": ")) else { continue };
        match key.trim() {
            "Path" | "Name" => {
                put(&mut now, l);
                now = Some(Now { one: One { name: value.replace('\\', "/"), size: 0, folder: false, at: l.all.len(), time: None }, link: false });
            }
            key => {
                let Some(n) = &mut now else { continue };
                match key {
                    "Size" => n.one.size = value.trim().parse().unwrap_or(0),
                    "Folder" => n.one.folder |= value == "+",
                    "Attributes" => n.one.folder |= value.trim_start().starts_with(['D', 'd']),
                    "Encrypted" => l.locked |= value == "+",
                    "Flags" => l.locked |= value.contains("encrypted"),
                    "Type" => {
                        n.one.folder |= value == "Directory";
                        // A "Hard link" is another file of the same archive, and it comes out as one.
                        n.link |= value.contains("symbolic link") || value.contains("junction");
                    }
                    "Symbolic Link" => n.link |= !value.trim().is_empty(),
                    _ => {}
                }
            }
        }
    }
    put(&mut now, l);
}

/// "-rw-r--r--  0 anna users 1234 Jan  1  2020 the name of it"
fn from_tar(text: &str, l: &mut Listed) {
    for (at, line) in text.lines().enumerate() {
        let mut rest = line;
        let mut word = || {
            rest = rest.trim_start();
            let n = rest.find(char::is_whitespace).unwrap_or(rest.len());
            let (w, r) = rest.split_at(n);
            rest = r;
            w
        };
        let what = word().chars().next().unwrap_or(' ');
        let (_, _, _, size) = (word(), word(), word(), word().parse::<u64>().unwrap_or(0));
        let (_, _, _) = (word(), word(), word());
        let name = rest.strip_prefix(' ').unwrap_or(rest).trim_end_matches('\r');
        if what == 'l' || what == 'h' {
            l.links += 1;
        } else if !name.is_empty() {
            // A folder of a disk image has a size of its own, which does not come out.
            l.all.push(One { name: name.trim_end_matches('/').into(), size: if what == 'd' { 0 } else { size }, folder: what == 'd', at, time: None });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_lists_of_the_three_programs() {
        let mut l = Listed::default();
        from_words("Path = sub/uno due.txt\nFolder = -\nSize = 6\nAttributes =  -rw-r--r--\nEncrypted = +\nSymbolic Link = \n\nPath = sub\nFolder = +\nSize = 0\n\nPath = scorciatoia\nFolder = -\nSize = 9\nSymbolic Link = /etc/passwd\n", &mut l);
        assert_eq!((l.all.len(), l.links, l.locked), (2, 1, true));
        assert_eq!((l.all[0].name.as_str(), l.all[0].size, l.all[0].folder, l.all[1].folder), ("sub/uno due.txt", 6, false, true));
        let mut l = Listed::default();
        from_words("Archive: x.rar\nDetails: RAR 5\n\n        Name: a\\perch\u{e9}: b.txt\n        Type: File\n        Size: 2048\n       Flags: encrypted \n\n        Name: a\n        Type: Directory\n\n        Name: l\n        Type: Unix symbolic link\n", &mut l);
        assert_eq!((l.all.len(), l.links, l.locked), (2, 1, true));
        assert_eq!((l.all[0].name.as_str(), l.all[0].size), ("a/perch\u{e9}: b.txt", 2048));
        let mut l = Listed::default();
        from_tar("-rw-r--r--  0 0      0        2048 Jun 12  2011 il mio file.txt\ndrwxr-xr-x  2 0      0        4096 Dec 24 14:21 dentro/\nlrwxrwxrwx  0 0 0 0 Jan  1  1970 l -> a\n", &mut l);
        assert_eq!((l.all.len(), l.links), (2, 1));
        assert_eq!((l.all[0].name.as_str(), l.all[0].size, l.all[1].name.as_str(), l.all[1].size), ("il mio file.txt", 2048, "dentro", 0));
    }
}
