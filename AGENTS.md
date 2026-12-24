# Agent rules

Shared rules for every coding agent in this repo (Claude Code, the Grok terminal, Grok Build). `CLAUDE.md` only imports this file, so edit the rules here.

## What this is

DamIT Desk, one desktop window for screening, a breach run and classification. The plugins and engine live in `damit`; the release this desk is tested against is pinned in `damit.lock`. Note changes in `CHANGELOG.md`.

## Build and test

- On the Windows PC, `python` and `python3` are Microsoft Store stubs that run nothing. Use `& "$HOME\miniforge3\python.exe"` in PowerShell wherever a command here says `python` or `python3`.
- Lock check: `python3 -m unittest tools/test_check_damit_lock.py`.
- Desktop (Python): `python app/desktop/tests/run_tests.py`. On Windows, `test_symlink_escape` errors (WinError 1314) unless the account may create symlinks; that is not your change.
- Web front end, from `app/`: `npm ci`, then `npx tsc --noEmit`, `npx eslint .` and `npm test`. `npm run build:desktop` rebuilds `desktop/damit_desktop/web`; commit the rebuilt output with the source change, since CI checks they match.

## Branches and pull requests

- Never commit to `main` or push to it. Every change lands through a pull request that PierreD reviews. Don't merge pull requests yourself.
- The folder you are working in picks your branch prefix:
  - `C:\Workspaces\agents\claude\...` uses `claude/<task>`
  - `C:\Workspaces\agents\grok-bot\...` uses `grok-bot/<task>`
  - `C:\Workspaces\agents\grok-build\...` uses `grok-build/<task>`
  - Cloud Grok Build sessions keep the `cursor/...` branch names they are given.
- Start each task from fresh `main`: `git fetch origin` then `git switch -c <prefix>/<task> origin/main`.
- Push when a piece of work is done: `git push -u origin <branch>`. Work that is only on the PC is not backed up.
- Stay in your own folder. Don't edit `C:\Workspaces\localrepo` (it stays on `main` as the source for the worktrees) or another agent's folder.

## Hygiene

- Don't commit secrets, credentials, build output, or `__pycache__` / `.pyc` files.
- Run the tests that cover what you changed before you push, and say in the pull request what you ran.
