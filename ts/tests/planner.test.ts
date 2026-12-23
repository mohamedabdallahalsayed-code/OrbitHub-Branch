import { describe, expect, it } from 'vitest';
import { analyzePlan } from '../src/modules/branch/planner/PlannerCore.js';
import { LinkRewriter } from '../src/modules/branch/planner/LinkRewriter.js';

const file = (path: string, mode = '100644', type = 'blob') => ({ path, mode, type, sha: `sha-${path}`, size: 40 });
const request = (tree: ReturnType<typeof file>[], extras: Record<string, unknown> = {}) => ({
  action: 'plan',
  owner: 'demo',
  repo: 'sample',
  baseBranch: 'main',
  baseSha: 'f29978d0c1e2',
  uniqueId: 'k3x9a2b7',
  now: 1795528800,
  tree,
  files: {},
  options: { exclude: [] },
  ...extras,
});

describe('TypeScript planner', () => {
  it('rewrites supported Markdown and HTML links while leaving external links and code examples alone', () => {
    const rewriter = new LinkRewriter(new Map([['logo.png', 'assets/logo.png'], ['report.pdf', 'docs/report.pdf']]));
    const before = [
      '![logo](./logo.png "title")',
      '[report](<report.pdf>)',
      '[logo]: logo.png',
      '```md',
      '![example](logo.png)',
      '```',
      '<img src="logo.png">',
      '[external](https://example.test/logo.png)',
    ].join('\n');
    const after = [
      '![logo](assets/logo.png "title")',
      '[report](<docs/report.pdf>)',
      '[logo]: assets/logo.png',
      '```md',
      '![example](logo.png)',
      '```',
      '<img src="assets/logo.png">',
      '[external](https://example.test/logo.png)',
    ].join('\n');
    expect(rewriter.rewrite('README.md', before)).toBe(after);
  });

  it('moves media and documents, deletes junk and committed env, rewrites links, and suggests leaving code in place', () => {
    const answer = analyzePlan(request(
      [file('README.md'), file('logo.png'), file('report.pdf'), file('index.ts'), file('.env'), file('debug.log'), file('package.json')],
      { files: { 'README.md': '![logo](./logo.png)\n[report](report.pdf)' } },
    ));
    expect(answer.status).toBe('ok');
    if (answer.status !== 'ok' || !answer.plan) throw new Error('expected a plan');
    const operations = answer.plan.operations;
    expect(operations.map((operation) => operation.key)).toEqual([
      'move:assets/logo.png', 'move:docs/report.pdf', 'delete:.env', 'delete:debug.log', 'update:README.md', 'create:.gitignore',
    ]);
    expect(operations.find((operation) => operation.key === 'update:README.md')).toMatchObject({ content: '![logo](assets/logo.png)\n[report](docs/report.pdf)' });
    expect(answer.plan.suggestions).toContainEqual(expect.objectContaining({ kind: 'keep_in_place', paths: ['index.ts'] }));
    expect(answer.plan.warnings.some((warning) => warning.includes('revoke'))).toBe(true);
    expect(answer.plan.summary).toMatchObject({ movedCount: 2, deletedCount: 2, updatedCount: 1, createdCount: 1 });
  });

  it('asks for only the safe file contents needed to update links and an existing gitignore', () => {
    const answer = analyzePlan(request([file('logo.png'), file('README.md'), file('index.html'), file('.gitignore'), file('x.log')]));
    expect(answer).toEqual({ contractVersion: 1, status: 'needs_files', paths: ['README.md', 'index.html', '.gitignore'] });
  });

  it('does not rewrite a link when its move was excluded', () => {
    const answer = analyzePlan(request(
      [file('logo.png'), file('report.pdf'), file('README.md')],
      { files: { 'README.md': '![logo](logo.png) [report](report.pdf)' }, options: { exclude: ['move:docs/report.pdf'] } },
    ));
    if (answer.status !== 'ok' || !answer.plan) throw new Error('expected a plan');
    const update = answer.plan.operations.find((operation) => operation.key === 'update:README.md');
    expect(update).toMatchObject({ content: '![logo](assets/logo.png) [report](report.pdf)' });
    expect(answer.plan.operations.some((operation) => operation.key === 'move:docs/report.pdf')).toBe(false);
  });

  it('marks truncated and empty plans as non-executable', () => {
    const truncated = analyzePlan(request([file('x.log')], { truncated: true }));
    expect(truncated.status).toBe('ok');
    if (truncated.status === 'ok') expect(truncated.plan).toMatchObject({ executable: false, blockers: ['tree_truncated'] });

    const empty = analyzePlan(request([file('README.md'), file('.gitignore'), file('src/index.ts')]));
    expect(empty.status).toBe('ok');
    if (empty.status === 'ok') expect(empty.plan).toMatchObject({ executable: false, blockers: ['no_changes'] });
  });

  it('rejects requests that include secret contents', () => {
    const answer = analyzePlan(request([file('README.md')], { files: { '.env': 'TOKEN=secret' } }));
    expect(answer).toMatchObject({ status: 'error', error: { code: 'VALIDATION_ERROR', httpStatus: 400 } });
  });
});
