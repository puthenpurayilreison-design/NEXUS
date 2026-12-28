# NEXUS: start here

For every AI and every person new to the project. NEXUS is a Windows/Linux desktop toolbox: a React + TypeScript page (`application/frontend/src/`) and a Rust engine (`application/backend/nexus-core/src/`) that the page asks with `nexusRpc('command', args)`. About 300 source files.

## Who works here

Arena, Claude and Google Antigravity work on the same repository with the same rules. This file is the only guide: do not make a copy of it for one tool.

| | Reads | Where it runs | Branch | Commands |
|---|---|---|---|---|
| Arena | this file, `ARENA.md` | its own Linux computer | the one its session gives (`arena/…`): never another | `./nexus …` |
| Claude | `CLAUDE.md`, which includes this file | Linux in the cloud | `./nexus new 1.0.0.XX claude` from `main` | `./nexus …` |
| Antigravity | this file, `.agents/skills/` | Reison's Windows PC | `./nexus new 1.0.0.XX antigravity` from `main` | `.\nexus.cmd …` in PowerShell |
| Muse | this file, `.arena/PROGRESS.md` | Reison's Muse computer (Linux) | `./nexus new 1.0.0.XX muse` from `main` (light sparse clone: `blob:none`, old installers/`archive/` out, ≥3 GB free; check no deleted files in `installers/` or `archive/` before any push) | `./nexus …`; CI reports read-only from the `ci-reports` branch; never work around the GitHub `workflows` permission |

- **One AI at a time.** A version belongs to who started it, until `./nexus deliver`. Before starting, read "Chi ci sta lavorando" in `.arena/PROGRESS.md`; if another AI has not delivered yet, stop and ask Reison. Two versions at once stop each other: the second cannot move `main` any more.
- **The memory is shared.** `.arena/PROGRESS.md` is for all three, not only for Arena.
- **On Windows** these work: `doctor`, `setup`, `new`, `find`, `map`, `demo`, `check`, `ship`, `wait`, `release`, `deliver`, `stop`. `run`, `dev`, `look` and `test` are for Linux: GitHub does the engine and the browser tests. Needs Git for Windows and Node.js 24. To look at the pages, open the demo in the browser of Antigravity.

## Read in this order

1. **[documentation/CODE_MAP.md](documentation/CODE_MAP.md)**, sections 1–5 (10 minutes): how the two halves talk, one action from the click to the disk, the rules, how to check a change. Sections 6–7 list **every file with what it is** and **every engine command with the files that call it**. It is rebuilt from the code by `./nexus check`, so its paths exist.
2. **[ARENA.md](ARENA.md)** (Italian), up to section 3, then section 4 as the index "to change X open Y", and section 5 before touching the look.
3. The comment at the top of each file says what the file is. Rust files start with `//!`.

To find something: `./nexus find <word>` searches the guide, the map and the code at once.

## Branches, versions, memory (first)

- `main` is always the latest good version; its number is the first `version` in `application/backend/Cargo.toml` and the top of `CHANGELOG.md`. Every released version has a tag (`v1.0.0.XX`) and a Releases page; old `claude-1.0.0.xx` / `arena-…` branches are history only, never start from them.
- First: `./nexus new 1.0.0.XX` (the number after main's). If your session gives you a branch (Arena), stay on it: the command moves it onto `main`, even an old one. If you are on `main`, it makes the branch of the version. Always forward: never rebase by hand, never `--force`.
- Keep the memory of the work in `.arena/PROGRESS.md` on that branch: read it at the start, update it after each step.
- `gh` works only through the REST API (`gh api repos/puthenpurayilreison-design/NEXUS/...`); GraphQL (`gh pr list/create`) is blocked here.
- Fixed branches: `main`, `ci-reports` (written by GitHub for `./nexus wait`, never touch), and the branch of the version in progress.

## How to work

- The loop: `./nexus setup`, `./nexus new 1.0.0.82`, edit, `./nexus check`, `./nexus ship "message"`, `./nexus wait`. At the end: `./nexus release "message"`, `./nexus wait` until every step is green (collect and publish too), then `./nexus deliver` (checks the Releases page has its 4 files and moves `main` forward). ARENA.md section 2 has the release step by step.
- Live preview with made-up data: `./nexus demo` (port 4173).
- Rust, Wine, NSIS and a browser are probably missing on your computer. That is expected: **do not look for them**. GitHub compiles, tests, takes pictures and makes the exe; `./nexus wait` brings the result back with git alone. GitHub Actions logs cannot be opened from here.
- With Rust and Chrome: `./nexus test <suite>` and `cd application/backend && cargo test -p nexus-core --lib`.

## Rules

- Do only what was asked. One push with all the fixes. Two attempts for each problem, then stop and report what you tried and the exact error.
- Never push to `main` by hand, never use `--force`: `main` moves only through `./nexus deliver`, after a green release (Reison's standing permission).
- The repository is public: no secrets, no personal data, no real IPTV links.
- The look has rules (ARENA.md section 5): use the ready pieces (`Win`, `GlassButton`, `GlassModal`, `SegmentedGlassBar`, `ActionMenu`, `island`), colours from CSS variables, Gold theme without blur, everything right in all four themes (NEXUS, Glassmorphism, Gold, Apple Classic) light and dark, motion only through `isMotionDisabled()`.
- Never invent numbers (progress, speed, quality). Deleted files go to the Recycle Bin; only what System Cleaner's last look found safe (caches, temporary files: GREEN) is deleted for good, as Reison asked in 1.0.0.70.
- Do not read `archive/`, `installers/`, `application/frontend/web-bundle/`, `node_modules/`, `target/`.
- Say only what you really tested. The Windows window is tested in Wine here, not on a real PC.
