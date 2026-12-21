---
name: nexus-release
description: Publishes a finished version of NEXUS on GitHub (exe, portable, Linux, Releases page) and moves main forward. Use only when Reison asks to release, publish or deliver a version.
---

# Release a version of NEXUS

On Windows write `.\nexus.cmd` where this says `./nexus`. Every step must succeed before the next one.

1. `CHANGELOG.md` has what is new under the version, with no empty `- ` line, and `.arena/PROGRESS.md` is up to date.
2. `./nexus ship "what changed"`, then `./nexus wait` until it is green. Red: fix everything it lists, then ship again.
3. `./nexus release "1.0.0.XX: what is new"`, once.
4. `./nexus wait`. "Not finished yet" is normal for 25-50 minutes: run it again. It must be green, collect and publish too.
5. `./nexus deliver`. It checks that the Releases page has its 4 files and moves `main` forward.
6. Tell Reison the link of the Releases page, what was fixed, and what was not tested.

If a step refuses, stop and report its exact message. Never push to `main` by hand, never `--force`, never rebase by hand, never a second release of the same number while the first is running.
