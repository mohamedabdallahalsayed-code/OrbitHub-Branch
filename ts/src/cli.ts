// npm run cli -- <owner> <repo>                      preview (reads only)
// npm run cli -- <owner> <repo> --execute            create the branch and the pull request
// npm run cli -- <owner> <repo> --rollback <branch>  delete a cleanup branch
import { parseArgs } from 'node:util';
import { BranchModule } from './modules/branch/BranchModule.js';
import { BranchModuleError } from './modules/branch/errors/BranchErrors.js';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { execute: { type: 'boolean', default: false }, rollback: { type: 'string' } },
  });
  const [owner, repo] = positionals;
  if (!owner || !repo) {
    console.log('Usage: npm run cli -- <owner> <repo> [--execute] [--rollback <branch>]');
    process.exitCode = 1;
    return;
  }

  const mod = await BranchModule.create();
  const octokit = await mod.auth.getInstallationOctokit(owner, repo);

  if (values.rollback) {
    await mod.engine.rollbackBranch(octokit, owner, repo, values.rollback);
    await mod.audit.logRollback(owner, repo, values.rollback);
    console.log(`Deleted branch ${values.rollback}`);
    return;
  }

  const plan = await mod.plans.createPlan(octokit, { owner, repo });
  console.log(`\n${owner}/${repo}  base ${plan.baseBranch} @ ${plan.baseSha.slice(0, 7)}  ->  ${plan.proposedBranchName}`);
  console.table(plan.operations.map((o) => ({ type: o.type, path: o.path, from: o.type === 'move' ? o.oldPath : '' })));
  console.log('Summary:', plan.summary);
  for (const w of plan.warnings) console.log('WARNING:', w);

  if (!values.execute) {
    console.log('\nPreview only. Add --execute to open a pull request.');
    return;
  }
  const result = await mod.engine.executePlan(octokit, plan, { expectedBaseSha: plan.baseSha });
  await mod.audit.logExecution({
    owner,
    repo,
    baseBranch: plan.baseBranch,
    branchName: result.branchName,
    prNumber: result.prNumber,
    prUrl: result.prUrl,
    summary: { ...plan.summary },
  });
  console.log(`\nPull request: ${result.prUrl}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof BranchModuleError ? `${err.code}: ${err.message}` : 'Unexpected error');
    process.exitCode = 1;
  })
  .finally(() => process.exit());
