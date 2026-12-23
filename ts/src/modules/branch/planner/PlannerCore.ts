import { z } from 'zod';
import { BranchModuleError, BranchValidationError } from '../errors/BranchErrors.js';
import { BranchSafetyGuard } from '../guards/BranchSafetyGuard.js';
import { PathRules } from '../guards/PathRules.js';
import type { AnalyzeResponse, CoreRequest, Operation, Plan } from '../core/contract.js';
import { GitignoreGenerator } from './GitignoreGenerator.js';
import { LinkRewriter } from './LinkRewriter.js';

const MAX_DELETIONS = 2000;
const MAX_LINK_FILES = 50;
const MAX_LINK_FILE_BYTES = 512 * 1024;
const MAX_LINK_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_UNIX_TIME = 4_102_444_800;

const RequestSchema = z.object({
  action: z.literal('plan'),
  owner: z.string().max(100),
  repo: z.string().max(100),
  baseBranch: z.string().max(255),
  baseSha: z.string().max(64),
  uniqueId: z.string().max(16),
  now: z.number(),
  tree: z.array(z.object({
    path: z.string().max(1024),
    type: z.string().max(16),
    sha: z.string().max(64).default(''),
    mode: z.string().max(8).default('100644'),
    size: z.number().int().default(0),
  })).max(200_000),
  files: z.record(z.string(), z.string()).default({}),
  truncated: z.boolean().default(false),
  options: z.object({ exclude: z.array(z.string()).max(500).default([]) }).default({ exclude: [] }),
});

type Entry = CoreRequest['tree'][number];
type Request = z.infer<typeof RequestSchema>;

class NeedsFiles extends Error {
  constructor(public readonly paths: string[]) { super('file contents are needed'); }
}

const lower = (value: string): string => value.toLowerCase();
const extension = (path: string): string => {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};
const baseName = (path: string): string => path.split('/').pop() ?? '';
const startsWith = (value: string, prefix: string): boolean => value.startsWith(prefix);
const isImage = (path: string): boolean => new Set(['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'ico']).has(extension(path));
const isDocument = (path: string): boolean => {
  const keep = new Set(['readme.md', 'license', 'license.md', 'contributing.md', 'changelog.md']);
  return new Set(['pdf', 'docx', 'pptx', 'md']).has(extension(path)) && !keep.has(lower(baseName(path)));
};
const isRootReadme = (entry: Entry): boolean => {
  const name = lower(entry.path);
  return name === 'readme' || (name.startsWith('readme.') && !name.includes('/'));
};

function detectStack(entries: readonly Entry[]): string[] {
  const stack: string[] = [];
  const add = (name: string): void => { if (!stack.includes(name)) stack.push(name); };
  for (const entry of entries) {
    if (entry.type !== 'blob' || PathRules.junkPattern(entry.path) === 'node_modules/') continue;
    const name = baseName(entry.path);
    const ext = extension(entry.path);
    if (name === 'package.json') add('Node.js');
    if (name === 'requirements.txt' || name === 'pyproject.toml' || ext === 'py') add('Python');
    if (name === 'pom.xml' || name === 'build.gradle' || ext === 'java') add('Java');
    if (ext === 'ts' || ext === 'tsx') add('TypeScript');
    if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) add('JavaScript');
    if (['cpp', 'cc', 'c', 'h', 'hpp'].includes(ext)) add('C/C++');
  }
  return stack;
}

/** In-memory repository index used to detect case-insensitive conflicts before GitHub is changed. */
class RepoIndex {
  private readonly entries = new Map<string, Entry>();
  private readonly lowered = new Set<string>();
  private readonly roots = new Map<string, string>();

  constructor(entries: readonly Entry[]) {
    for (const entry of entries) {
      if (!this.entries.has(entry.path)) this.entries.set(entry.path, entry);
      this.lowered.add(lower(entry.path));
      const root = entry.path.split('/')[0] ?? '';
      if (!this.roots.has(lower(root))) {
        const isFile = root === entry.path && entry.type !== 'tree';
        this.roots.set(lower(root), isFile ? '' : root);
      }
    }
  }

  public has(path: string): boolean { return this.entries.has(path); }
  public get(path: string): Entry | undefined { return this.entries.get(path); }
  public hasIgnoringCase(path: string): boolean { return this.lowered.has(lower(path)); }
  public folderName(wanted: string): string { return this.roots.get(lower(wanted)) ?? wanted; }
}

function starterReadme(repo: string, stack: readonly string[], hasAssets: boolean, hasDocs: boolean): string {
  const uses = (name: string): boolean => stack.includes(name);
  let text = `# ${repo}\n\n> Organized by OrbitHub - Clean Repos. Clear Minds.\n\n## Technologies\n`;
  if (stack.length === 0) text += '- Not detected yet\n';
  for (const item of stack) text += `- ${item}\n`;
  text += '\n## Project structure\n```text\n';
  if (hasAssets) text += 'assets/   images and media\n';
  if (hasDocs) text += 'docs/     documents and guides\n';
  text += '.gitignore\nREADME.md\n```\n\n## Getting started\n1. Clone the repository.\n';
  if (uses('Node.js') || uses('TypeScript') || uses('JavaScript')) text += '2. Run `npm install`.\n';
  else if (uses('Python')) text += '2. Run `pip install -r requirements.txt`.\n';
  else text += '2. Follow the build notes for your language.\n';
  return text;
}

function moveOperation(from: string, to: string, entry: Entry): Operation {
  return { key: `move:${to}`, type: 'move', oldPath: from, path: to, sha: entry.sha, mode: entry.mode, reason: isImage(from) ? 'صورة في الجذر / Image in the root folder' : 'مستند في الجذر / Document in the root folder' };
}

function plan(request: Request): Plan {
  if (!PathRules.isValidOwnerOrRepo(request.owner)) throw new BranchValidationError(['owner is invalid']);
  if (!PathRules.isValidOwnerOrRepo(request.repo)) throw new BranchValidationError(['repo is invalid']);
  if (!PathRules.isSafeRefName(request.baseBranch)) throw new BranchValidationError(['baseBranch is invalid']);
  if (!/^[0-9a-f]{7,64}$/.test(request.baseSha)) throw new BranchValidationError(['baseSha is invalid']);
  if (!/^[a-z0-9]{6,16}$/.test(request.uniqueId)) throw new BranchValidationError(['uniqueId must be 6-16 characters of a-z and 0-9']);
  if (!Number.isInteger(request.now) || request.now <= 0 || request.now > MAX_UNIX_TIME) throw new BranchValidationError(['now must be a unix time in seconds']);
  for (const path of Object.keys(request.files)) if (PathRules.isSensitivePath(path)) throw new BranchValidationError([`never send the content of secret files: ${path}`]);

  const branchDate = new Date(request.now * 1000).toISOString().slice(0, 10).replaceAll('-', '');
  const entries: Entry[] = [];
  const warnings: string[] = [];
  for (const entry of request.tree) {
    if (!PathRules.isValidRepoPath(entry.path) || entry.sha.length === 0) warnings.push('Skipped a file with an unusable path.');
    else entries.push(entry);
  }
  const stack = detectStack(entries);
  const original = new RepoIndex(entries);
  const excluded = new Set(request.options.exclude);
  const moves: Operation[] = [];
  const deletions: Operation[] = [];
  const updates: Operation[] = [];
  const creations: Operation[] = [];
  const patterns = new Set<string>();
  const movedTo = new Set<string>();
  const codeFiles: string[] = [];
  let tooManyDeletions = false;

  for (const file of entries) {
    if (file.type !== 'blob' || PathRules.isUnderGithubDir(file.path)) continue;
    const env = PathRules.envPattern(file.path);
    const junk = PathRules.junkPattern(file.path);
    let operation: Operation | undefined;
    let ignorePattern: string | undefined;
    let suggestion = false;
    let warning = '';

    if (env) {
      operation = { key: `delete:${file.path}`, type: 'delete', path: file.path, sha: file.sha, sensitive: true, reason: 'ملف أسرار تم عمل commit له / Committed secrets file. Deleting it does not remove it from git history: revoke the keys.' };
      ignorePattern = env;
    } else if (junk) {
      operation = { key: `delete:${file.path}`, type: 'delete', path: file.path, sha: file.sha, sensitive: false, reason: 'ملف مؤقت تم عمل commit له / Junk file that was committed. A .gitignore entry alone would not remove it.' };
      ignorePattern = junk;
    } else if (!file.path.includes('/') && (isImage(file.path) || isDocument(file.path))) {
      const folder = isImage(file.path) ? 'assets' : 'docs';
      const targetFolder = original.folderName(folder);
      const target = targetFolder ? `${targetFolder}/${file.path}` : '';
      if (file.mode === '120000') warning = `${file.path} is a symbolic link and was not moved (its target would break).`;
      else if (!targetFolder) warning = `${file.path} was not moved: a file named "${folder}" is in the way.`;
      else if (original.hasIgnoringCase(target)) warning = `${file.path} was not moved: ${target} already exists.`;
      else operation = moveOperation(file.path, target, file);
    } else if (!file.path.includes('/') && BranchSafetyGuard.isCodeFile(file.path)) {
      suggestion = true;
    }

    if (warning) warnings.push(warning);
    if (suggestion || (operation && operation.type === 'move' && BranchSafetyGuard.isCodeFile(file.path))) codeFiles.push(file.path);
    if (ignorePattern && !excluded.has(`gitignore:${ignorePattern}`)) patterns.add(ignorePattern);
    if (!operation || excluded.has(operation.key)) continue;
    if (operation.type === 'delete') {
      if (deletions.length < MAX_DELETIONS) deletions.push(operation);
      else tooManyDeletions = true;
    } else if (movedTo.has(lower(operation.path))) {
      warnings.push(`${file.path} was not moved: another file differs from it only in letter case.`);
    } else {
      movedTo.add(lower(operation.path));
      moves.push(operation);
    }
  }
  if (tooManyDeletions) warnings.push('Too many junk files: only the first 2000 deletions are planned.');

  const suggestions: Plan['suggestions'] = codeFiles.map((path) => ({ kind: 'keep_in_place', paths: [path], reason: 'الكود يبقى في مكانه / Code stays where it is so imports and build paths keep working.' }));
  if (codeFiles.length >= 3) suggestions.push({ kind: 'suggest_move', paths: codeFiles, target: 'src/', reason: 'عدة ملفات كود في الجذر، يمكنك نقلها إلى src/ بنفسك / Several code files sit in the root: you may move them to src/ yourself.' });

  const hasGitignore = original.has('.gitignore');
  const gitignore = original.get('.gitignore');
  const editableGitignore = Boolean(gitignore && gitignore.mode !== '120000');
  const needed: string[] = [];
  const linkFiles: Entry[] = [];
  if (moves.length > 0) {
    let total = 0;
    for (const entry of entries) {
      if (entry.type !== 'blob' || entry.mode === '120000' || !LinkRewriter.canContainLinks(entry.path) || PathRules.isUnderGithubDir(entry.path) || PathRules.junkPattern(entry.path) || PathRules.isSensitivePath(entry.path)) continue;
      if (entry.size > MAX_LINK_FILE_BYTES || linkFiles.length === MAX_LINK_FILES || total + entry.size > MAX_LINK_TOTAL_BYTES) {
        warnings.push(`Links in ${entry.path} were not checked (file too large or too many files).`);
        continue;
      }
      total += entry.size;
      linkFiles.push(entry);
      if (request.files[entry.path] === undefined) needed.push(entry.path);
    }
  }
  if (editableGitignore && patterns.size > 0 && request.files['.gitignore'] === undefined) needed.push('.gitignore');
  if (needed.length > 0) throw new NeedsFiles(needed);

  const renames = new Map<string, string>();
  for (const operation of moves) {
    if (operation.type !== 'move') continue;
    renames.set(operation.oldPath, operation.path);
    if (extension(operation.path) === 'md') warnings.push(`Check the relative links inside ${operation.path}: they are not rewritten.`);
  }
  const linker = new LinkRewriter(renames);
  for (const entry of linkFiles) {
    const before = request.files[entry.path] ?? '';
    const after = linker.rewrite(entry.path, before);
    if (after !== before) updates.push({ key: `update:${entry.path}`, type: 'update', path: entry.path, mode: entry.mode, before, content: after, reason: 'تحديث الروابط / Links updated after files were moved' });
  }

  if (!entries.some(isRootReadme)) {
    const movesInto = (folder: string): boolean => moves.some((operation) => lower(operation.path).startsWith(folder));
    creations.push({ key: 'create:README.md', type: 'create', path: 'README.md', mode: '100644', content: starterReadme(request.repo, stack, movesInto('assets/'), movesInto('docs/')), reason: 'README.md غير موجود / README.md was missing' });
  }
  const gitignoreGenerator = new GitignoreGenerator();
  if (!hasGitignore) {
    creations.push({ key: 'create:.gitignore', type: 'create', path: '.gitignore', mode: '100644', content: gitignoreGenerator.create(stack, [...patterns].sort()), reason: '.gitignore غير موجود / .gitignore was missing' });
  } else if (editableGitignore && patterns.size > 0) {
    const before = request.files['.gitignore'] ?? '';
    const content = gitignoreGenerator.extend(before, [...patterns].sort());
    if (content !== before) updates.push({ key: 'update:.gitignore', type: 'update', path: '.gitignore', mode: gitignore?.mode ?? '100644', before, content, reason: 'إضافة أنماط ناقصة / Missing patterns added' });
  }

  const operations = [...moves, ...deletions, ...updates, ...creations].filter((operation) => !excluded.has(operation.key));
  const proposedBranchName = `orbithub/cleanup-${branchDate}-${request.uniqueId}`;
  const guard = new BranchSafetyGuard();
  guard.assertSafeTargetBranch(proposedBranchName);
  dryRun(entries, operations);

  if (operations.some((operation) => operation.type === 'delete' && operation.sensitive)) {
    warnings.push('A .env file was committed. Deleting it does not remove it from git history: revoke every key inside it. / ملف .env موجود في git، حذفه لا يمسحه من التاريخ: اعمل Revoke لكل المفاتيح.');
  }
  const blockers: string[] = [];
  if (request.truncated) {
    warnings.push('GitHub truncated the file list, so this plan may be incomplete.');
    blockers.push('tree_truncated');
  }
  if (operations.length === 0) {
    warnings.push('Nothing to change: the repository already looks organized.');
    blockers.push('no_changes');
  }

  const sortedPatterns = [...patterns].sort();
  const summary = {
    createdCount: operations.filter((operation) => operation.type === 'create').length,
    movedCount: operations.filter((operation) => operation.type === 'move').length,
    updatedCount: operations.filter((operation) => operation.type === 'update').length,
    deletedCount: operations.filter((operation) => operation.type === 'delete').length,
    gitignoreEntriesCount: sortedPatterns.length,
    keptInPlaceCount: suggestions.filter((suggestion) => suggestion.kind === 'keep_in_place').length,
    suggestionCount: suggestions.length,
  };
  return { owner: request.owner, repo: request.repo, baseBranch: request.baseBranch, baseSha: request.baseSha, proposedBranchName, executable: blockers.length === 0, blockers, detectedStack: stack, operations, suggestions, gitignorePatterns: sortedPatterns, warnings, summary };
}

function dryRun(entries: readonly Entry[], operations: readonly Operation[]): void {
  const tree = new Map(entries.map((entry) => [entry.path, { ...entry }]));
  const pathCounts = new Map<string, number>();
  for (const entry of tree.values()) {
    const key = lower(entry.path);
    pathCounts.set(key, (pathCounts.get(key) ?? 0) + 1);
  }
  const addPath = (path: string): void => { pathCounts.set(lower(path), (pathCounts.get(lower(path)) ?? 0) + 1); };
  const removePath = (path: string): void => {
    const key = lower(path);
    const count = pathCounts.get(key) ?? 0;
    if (count <= 1) pathCounts.delete(key);
    else pathCounts.set(key, count - 1);
  };
  const hasCaseInsensitive = (path: string): boolean => (pathCounts.get(lower(path)) ?? 0) > 0;
  for (const operation of operations) {
    if (operation.type === 'move') {
      if (hasCaseInsensitive(operation.path)) throw new BranchValidationError([`move target already exists: ${operation.path}`]);
      const entry = tree.get(operation.oldPath);
      if (!entry) throw new BranchValidationError([`path not found: ${operation.oldPath}`]);
      tree.delete(operation.oldPath);
      removePath(operation.oldPath);
      tree.set(operation.path, { ...entry, path: operation.path });
      addPath(operation.path);
    } else if (operation.type === 'delete') {
      if (!tree.delete(operation.path)) throw new BranchValidationError([`path not found: ${operation.path}`]);
      removePath(operation.path);
    } else if (operation.type === 'create') {
      if (hasCaseInsensitive(operation.path)) throw new BranchValidationError([`file already exists: ${operation.path}`]);
      tree.set(operation.path, { path: operation.path, sha: '(new)', mode: operation.mode, type: 'blob', size: operation.content.length });
      addPath(operation.path);
    } else {
      const entry = tree.get(operation.path);
      if (!entry) throw new BranchValidationError([`path not found: ${operation.path}`]);
      tree.set(operation.path, { ...entry, sha: '(new)' });
    }
  }
}

function errorAnswer(code: string, status: number, message: string): AnalyzeResponse {
  return { contractVersion: 1, status: 'error', error: { code, httpStatus: status, message } };
}

/** TypeScript implementation of the planning contract previously implemented by the large C++ core. */
export function analyzePlan(input: unknown): AnalyzeResponse {
  const parsed = RequestSchema.safeParse(input);
  if (!parsed.success) return errorAnswer('VALIDATION_ERROR', 400, parsed.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; '));
  try {
    return { contractVersion: 1, status: 'ok', plan: plan(parsed.data) };
  } catch (error) {
    if (error instanceof NeedsFiles) return { contractVersion: 1, status: 'needs_files', paths: error.paths };
    if (error instanceof BranchModuleError) return errorAnswer(error.code, error.statusCode, error.message);
    return errorAnswer('INTERNAL_ERROR', 500, 'unexpected error');
  }
}
