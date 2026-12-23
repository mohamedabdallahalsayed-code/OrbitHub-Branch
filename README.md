# OrbitHub Branch

Tidies a GitHub repository on an isolated branch and opens a pull request. The base branch is never written; the repository owner chooses whether to merge.

- Root images move to `assets/`; documents move to `docs/`.
- Committed junk and `.env` files are removed from the new tree.
- Relative links in README and HTML files follow moved files.
- Missing README and `.gitignore` files are created; an existing `.gitignore` is only extended.
- Source code is left in place and may be shown as a suggestion.

## Architecture

| Part | Language | Responsibility |
| --- | --- | --- |
| `ts/src/modules/branch/planner/` | TypeScript | Builds the cleanup plan, rewrites links, creates README and `.gitignore`. |
| `cpp/src/` | C++17, three files | Makes a final independent safety check on a branch and its operations. |
| `ts/src/modules/branch/engine/` | TypeScript | Applies an approved plan through GitHub's Git Data API. |

Flow: TypeScript reads the GitHub tree and needed file contents, builds a preview, asks the C++ guard to check it, and returns it to the user. After confirmation, TypeScript checks safety again, verifies the base SHA is unchanged, creates a commit on `orbithub/*`, opens a pull request, and records an audit entry.

### The three C++ files

| File | Purpose |
| --- | --- |
| `cpp/src/main.cpp` | Reads the request and prints the result. |
| `cpp/src/BranchRules.hpp` | Checks branch names, paths, source files, and secret names. |
| `cpp/src/ChangeRules.hpp` | Checks each requested change and prevents duplicate paths. |

C++ does not build the plan. Its small guard is called by `NativeGuardClient` in `core/CoreClient.ts`. Planning is in `planner/PlannerCore.ts`.

## Build and verify

Build the native safety gate with g++ 9+ (MSYS2 UCRT64 on Windows):

```text
cpp\build.bat          Windows
sh cpp/build.sh        Linux, macOS, Git Bash
cpp\run-demo.bat       Windows: safe-branch check
```

Then, from `ts/` with Node 22.12+ or 24+:

```text
npm ci
npm run build          TypeScript type check
npm test               mocked GitHub plus the real C++ safety gate
```

## Configure and run

Copy `ts/.env.example` to `ts/.env` and set `GITHUB_APP_ID` and the private key. Do not commit either value. The GitHub App needs Contents and Pull requests read/write permissions and must be installed on the repository.

```text
npm run cli -- <owner> <repo>                                  preview, reads only
npm run cli -- <owner> <repo> --execute                        branch and pull request
npm run cli -- <owner> <repo> --rollback orbithub/cleanup-...  delete a cleanup branch
```

`npm run api` serves the handlers from `ts/api/branch/` on `127.0.0.1`:

| Handler | Input |
| --- | --- |
| `POST preview` | `owner`, `repo`, `baseBranch?` |
| `POST execute` | `owner`, `repo`, `expectedBaseSha`, `baseBranch?`, `exclude?`, `actorId?` |
| `POST rollback` | `owner`, `repo`, `branchName` |
| `GET logs` | `limit?` |

## Security

**The handlers have no authentication or authorization.** Anyone who can call them can open or delete cleanup branches in repositories where the app is installed, and `logs` returns records for all repositories. `actorId` is not verified. Deploy behind a layer that signs users in and checks their repository access.

The planner and both guards enforce these rules:

- Only `orbithub/*` branches can be written. `main` and `master` are protected; force updates are rejected.
- `.github/` and `.git/` paths are protected. Secret contents are never fetched or written.
- Only junk files and committed `.env` files can be deleted. Removing a secret from the new tree does not remove it from Git history; revoke its keys.
- Execution is refused if the base branch changed after preview, and the server rebuilds the plan before writing.
- Rollback is refused if the branch has other commits or its pull request was merged. GitHub has no conditional delete, so a push between the check and deletion cannot be detected.

## Audit log

With `DATABASE_URL`, PostgreSQL stores audit records and the table is created on startup. Without it, records stay in memory and are lost on exit. `AUDIT_REQUIRED=true` or `NODE_ENV=production` requires PostgreSQL. If GitHub created a pull request but the audit write fails, the result still reports the pull request with `audited: false`.

## Plan contract and design

The JSON contract remains `ok` with a plan, `needs_files` with paths the planner wants TypeScript to fetch, or `error` with a code, message, and HTTP status. `core/contract.ts` validates responses. Request and expected-answer examples are in `ts/examples/`.

The C++ OOP example is intentionally small: `BranchRules` and `ChangeRules` group related checks; a `Change` describes one requested edit, and `CheckResult` carries the decision. TypeScript owns planning and the GitHub workflow.

## Limits

- GitHub execute and rollback behavior is tested with mocks; preview has been run against GitHub.
- PostgreSQL and WebAssembly builds have not been verified.
- Links inside moved Markdown files are warned about, not rewritten. HTML `srcset` and CSS `url()` are not rewritten.
- Up to 50 README/HTML files of 512 KB each are checked for links, with an 8 MB total content limit.

## Guides

- [Hands-on testing guide](docs/USER_TESTING_GUIDE_AR.md)
- [How OOP is used in this project](docs/OOP_GUIDE_AR.md)
- [Branch flow diagram](docs/branch-flow-ar.svg)

![رسم تدفق جزء البرانش](docs/branch-flow-ar.svg)
