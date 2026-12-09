![OrbitHub Branch](assets/banner.svg)

# OrbitHub Branch

Cleans up a GitHub repository without touching `main`: images go to `assets/`, documents to `docs/`, committed junk and
`.env` files are deleted, README links are fixed, a README and `.gitignore` are created if missing. Source code is never
moved, only suggested. Everything lands on a separate `orbithub/*` branch and a pull request; the user merges it.

It follows the team workflow **Fetch (TypeScript) -> Think (C++) -> Show**:

```
OrbitHub-Branch/
  cpp/   the "Think" part. Pure C++17, no dependencies: analyze(json) -> json.  This is where the OOP is.
  ts/    the "Fetch" and "Execute" part: GitHub App login, reads the repo, calls cpp/bin/branch.exe,
         writes the result to GitHub (blobs, tree, commit, branch, pull request), audit log, API handlers.
```

## Run

**C++ (needs g++, e.g. MSYS2 UCRT64)**
```
cd cpp
build.bat        builds binranch.exe and runs the 18 tests
run-demo.bat     prints a cleanup plan for examples\messy-repo.json (works without a compiler, branch.exe is included)
```

**TypeScript (Node 20+)**
```
cd ts
npm install
npm test                                   41 tests (GitHub is mocked; the real C++ core is used if cppinranch.exe exists)
copy .env.example .env                     then fill in GITHUB_APP_ID and the private key (never commit it)
npm run cli -- <owner> <repo>              preview (read only)
npm run cli -- <owner> <repo> --execute    create the branch and the pull request
npm run cli -- <owner> <repo> --rollback orbithub/cleanup-...
```
The GitHub App must be installed on the repository. `DATABASE_URL` is optional (PostgreSQL audit log; memory is used without it).
`ts/api/branch/*.ts` are Vercel-style handlers: `preview`, `execute`, `rollback`, `logs`.

## How the two parts talk

`ts` sends the file list of the repository to `cpp/bin/branch.exe` as JSON and gets the plan back, validated against
`ts/src/modules/branch/core/contract.ts` (Zod). If the core needs the text of the README or `.gitignore` it answers
`needs_files`, `ts` fetches those files and asks again. `ts` never decides what to change; it only fetches and executes.
Before writing, `ts` runs its own guard again (main/master, only `orbithub/*`, nothing in `.github/`, no code moves),
checks that the base branch did not move since the preview (`expectedBaseSha`), and spaces its GitHub calls out (`WriteThrottler`).

## Input and output

Request (see `examples/messy-repo.json`): `owner`, `repo`, `baseBranch`, `baseSha`, `uniqueId`, `now`, `tree[]`
(`path`, `type`, `sha`, `mode`, `size`), optional `files` (text of `README.md`, root `*.html`, `.gitignore`),
optional `options.exclude` (keys of changes the user unchecked, e.g. `move:docs/a.pdf`).

Answers (always JSON, the program never crashes on bad input):
- `{"status":"ok","plan":{...}}`: `proposedBranchName`, `operations[]` (`move`, `delete`, `update`, `create`),
  `suggestions[]`, `warnings[]`, `executable`, `blockers[]`, `summary`.
- `{"status":"needs_files","paths":[...]}`: send these file contents in `files` and ask again.
- `{"status":"error","error":{"code","message","httpStatus"}}`.

A second action, `{"action":"guard","targetBranch":"...","operations":[...]}`, runs the safety rules alone. Call it right before writing.

Safety rules: only `orbithub/*` branches, never `main`/`master`; nothing inside `.github/`; code files are never moved;
only junk and committed `.env` files can be deleted (the plan warns to revoke the keys, they stay in git history);
secret files are never read or written; a truncated tree or an empty plan cannot be executed.

## The OOP in this project (how it is used)

**1. Inheritance and polymorphism: `Operation` (src/operations.hpp)**
`Operation` is an abstract class with `apply()` and `toJson()`. `MoveOperation`, `DeleteOperation`, `CreateOperation` and
`UpdateOperation` each implement them differently. The planner keeps a `vector<unique_ptr<Operation>>` and calls
`op->apply(tree)` without knowing which kind it holds. That is polymorphism, and it is also what makes the dry run work:
every operation is applied to a copy of the repository in memory.

**2. Polymorphism again: `FileRule` (src/rules.hpp)**
One class per kind of file: `SecretRule`, `JunkRule`, `AssetRule`, `DocumentRule`, `CodeRule`. Each one answers `matches(file)` and
`decide(file)`. The planner loops over the rules and the first match wins. To support a new kind of file you add a class
and do not touch the planner.

**3. Encapsulation: `RepoTree` (src/repo_tree.hpp)**
The map of files is private. The only way to change it is `add()` and `remove()`, and both throw if the change makes no sense
(adding something that exists, removing something missing). Nothing outside can put the tree in a bad state.

**4. Exception hierarchy: `BranchError` (src/errors.hpp)**
`InvalidInputError`, `ProtectedBranchError`, `ProtectedPathError` and `UnsafeOperationError` all derive from `BranchError`,
so `analyze()` catches one base type and turns any of them into a JSON error with its code and HTTP status.

**5. Composition: `Planner` and `Guard`**
`Planner` owns a list of rules and a `Guard`, and builds the plan by asking them. Each class has one job:
rules decide, operations act, the guard vetoes, the planner coordinates. The rules are passed into the planner's
constructor, so tests (or a future feature) can give it different ones.


## Files

```
cpp/src/operations.hpp   Operation and its four subclasses      cpp/src/rules.hpp    FileRule and its five subclasses
cpp/src/repo_tree.hpp    RepoTree                               cpp/src/guard.hpp    Guard
cpp/src/planner.*        Planner                                cpp/src/errors.hpp   exception classes
cpp/src/analyze.*        JSON in, JSON out                      cpp/src/main.cpp     command line
cpp/tests/tests.cpp      18 tests                               cpp/examples/        sample request and its plan
ts/src/modules/branch/   auth, core client, plan service, engine (GitDataBranchService), guard, audit log
ts/tests/                41 tests
```

## Not done
Login for the users of the site (the handlers trust `actorId` from the request), the WebAssembly build of the core
(the code is plain C++17 and should compile with Emscripten, but that was not tried), and a run of `--execute` against a real repository.
