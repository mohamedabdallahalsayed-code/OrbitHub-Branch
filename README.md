# OrbitHub Branch

Tidies a GitHub repository on a separate branch and opens a pull request. `main` is never written; the owner decides
whether to merge.

- Images in the root move to `assets/`, documents to `docs/`.
- Committed junk (`*.log`, `*.tmp`, `node_modules/`, ...) and `.env` files are deleted.
- Relative links in `README.md` and HTML files follow the moved files.
- A missing `README.md` or `.gitignore` is created; an existing `.gitignore` is only appended to.
- Source code is never moved, only suggested.

## Architecture

| Part | Language | Responsibility |
| --- | --- | --- |
| `cpp/` | C++17, no dependencies | Decides. `analyze(json) -> json`, no network, no clock, no randomness. |
| `ts/` | TypeScript, Node 22+ | Fetches from GitHub, calls the core, executes the approved plan, records it. |

Flow: fetch tree, plan (C++), preview, user confirms, guard, blobs, tree, commit, branch, pull request, audit record.

## Build and test

C++ (g++ 9 or newer; on Windows MSYS2 UCRT64):

```
cpp\build.bat          Windows: bin\branch.exe, then the tests
sh cpp/build.sh        Linux, macOS, Git Bash: bin/branch, then the tests
cpp\run-demo.bat       Windows: plan for cpp\examples\messy-repo.json
```

TypeScript (Node 22.12+ or 24+; build the C++ core first, or the integration tests are skipped):

```
cd ts
npm ci
npm run build          type check
npm test               GitHub is mocked, the C++ core is real
```

## Configure and run

Copy `ts/.env.example` to `ts/.env` and set `GITHUB_APP_ID` and the private key. Never commit either file.
The GitHub App needs Contents and Pull requests (read and write) and must be installed on the repository.
Each token it requests covers that one repository and those two permissions.

```
npm run cli -- <owner> <repo>                                  preview, reads only
npm run cli -- <owner> <repo> --execute                        branch and pull request
npm run cli -- <owner> <repo> --rollback orbithub/cleanup-...  delete a cleanup branch
```

`npm run api` serves the handlers of `ts/api/branch/` (Vercel-style) on `127.0.0.1` for local use:

| Handler | Input |
| --- | --- |
| `POST preview` | `owner`, `repo`, `baseBranch?` |
| `POST execute` | `owner`, `repo`, `expectedBaseSha` (from the preview), `baseBranch?`, `exclude?`, `actorId?` |
| `POST rollback` | `owner`, `repo`, `branchName` |
| `GET logs` | `limit?` |

## Guides (Arabic)

- [Hands-on testing guide](docs/USER_TESTING_GUIDE_AR.md)
- [How OOP is used in this project](docs/OOP_GUIDE_AR.md)

## Security

**The handlers have no authentication or authorization.** Whoever can call them can open or delete cleanup branches
in any repository where the app is installed, and `logs` returns records of all repositories. `actorId` is not verified.
Deploy them only behind a layer that signs the user in and checks their access to the repository.

What is enforced, in both C++ and TypeScript where it applies:

- Only `orbithub/*` branches are written. Never `main` or `master`, never a force update.
- Nothing under `.github/` or `.git/`. Secret files are never read or written.
- Only junk and committed `.env` files can be deleted. Deleting does not remove them from git history: revoke the keys.
- Execution is refused if the base branch moved since the preview, and the plan is rebuilt on the server.
- Rollback is refused once the branch has other commits or its pull request is merged. GitHub offers no conditional
  delete, so a push during the check itself cannot be detected.

## Audit log

PostgreSQL when `DATABASE_URL` is set (the table is created on start). Without it, records live in memory and are lost
on exit. With `AUDIT_REQUIRED=true` or `NODE_ENV=production` the module refuses to start without PostgreSQL.
A pull request that was created is still reported if writing its record fails (`audited: false`).

## Core contract

Request: see `cpp/examples/messy-repo.json`; the answer to it is `messy-repo.plan.json`. Answers are `ok` (with a
`plan`), `needs_files` (send the listed file contents and ask again) or `error` (`code`, `message`, `httpStatus`).
The action `guard` checks a branch name and a list of operations on their own. `ts/src/modules/branch/core/contract.ts`
validates every answer.

## Design

| Pattern | Where |
| --- | --- |
| Command | `Operation`, with `MoveOperation`, `DeleteOperation`, `CreateOperation`, `UpdateOperation` (`operations.hpp`) |
| Strategy | `FileRule` classes used by `FileClassifier` (`rules.hpp`); `IgnoreStrategy` classes used by `GitignoreGenerator` (`gitignore.hpp`) |
| Encapsulation | `RepoTree`, the in-memory copy the dry run changes (`repo_tree.hpp`) |
| Coordination | `OrganizerPlanner` (`organizer_planner.cpp`), `LinkChecker` (`link_checker.cpp`), `Guard` (`guard.hpp`) |
| Exceptions | `BranchError` and its subclasses (`errors.hpp`), `BranchModuleError` in TypeScript |

## Limits

- `--execute` and rollback have been tested with a mocked GitHub only. The preview has been run against a real repository.
- The PostgreSQL store has not been run against a real database.
- WebAssembly: `cpp/build-wasm.sh` is provided but has not been run (no Emscripten here), and `ts` has no WASM client.
- Relative links inside moved Markdown files are not rewritten; the plan warns about each one.
- HTML `srcset` and CSS `url()` references are not rewritten.
- Up to 50 README/HTML files of 512 KB or less are checked for links.
