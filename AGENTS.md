# NEXUS

Read [ARENA.md](ARENA.md) up to section 3 (in Italian), then use section 4 as an index. Nothing else is needed.

- Rust, Wine, NSIS and a browser are probably missing here. That is expected: **do not look for them**. GitHub compiles, tests and makes the exe.
- GitHub Actions logs and artifacts cannot be opened from here. `./nexus wait` brings the result, the errors and the pictures with git alone.
- The loop: `./nexus setup`, `./nexus new 1.0.0.49`, edit, `./nexus ship "message"`, `./nexus wait`. The exe only at the end: `./nexus release "message"`.
- The look has rules (ARENA.md, section 5): use the ready pieces, do not invent new ones.
- Live preview: `./nexus demo` (port 4173, made-up data).
- Do only what was asked. One push with all the fixes. Two attempts for each problem, then stop and report.
- Never push to `main`, never use `--force`. The repository is public: no secrets, no personal data.
- Do not read `archive/`, `installers/`, `application/frontend/web-bundle/`.
