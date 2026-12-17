# NEXUS

Read [ARENA.md](ARENA.md) first (one page, in Italian): which file to open for everything, the commands, the tests, the rules.

- `./nexus` lists every command. `./nexus find <word>` tells which file to open.
- New work: `./nexus new 1.0.0.46` starts a branch from the newest version. Send it with `./nexus ship "message"`: GitHub builds the exe.
- Never push to `main`, never use `--force`. The repository is public: no secrets, no personal data.
- Do not read `archive/`, `installers/` or `application/frontend/web-bundle/`: old material, packages and built files.
