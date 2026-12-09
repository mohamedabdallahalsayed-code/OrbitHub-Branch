import { BranchModule } from '../../src/modules/branch/BranchModule.js';
import { BranchSafetyGuard } from '../../src/modules/branch/guards/BranchSafetyGuard.js';
import { postHandler } from '../../src/modules/branch/http.js';

export default postHandler(async (body) => {
  const mod = await BranchModule.create();
  const input = mod.guard.validate(BranchSafetyGuard.schemas.execute, body);
  const octokit = await mod.auth.getInstallationOctokit(input.owner, input.repo);

  // Always plan again: a plan sent by the browser is never trusted.
  const plan = await mod.plans.createPlan(octokit, {
    owner: input.owner,
    repo: input.repo,
    ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
    ...(input.exclude ? { exclude: input.exclude } : {}),
  });
  const result = await mod.engine.executePlan(octokit, plan, { expectedBaseSha: input.expectedBaseSha });

  await mod.audit.logExecution({
    ...(input.actorId ? { actorId: input.actorId } : {}),
    owner: plan.owner,
    repo: plan.repo,
    baseBranch: plan.baseBranch,
    branchName: result.branchName,
    prNumber: result.prNumber,
    prUrl: result.prUrl,
    summary: { ...plan.summary },
  });
  return { branchName: result.branchName, commitSha: result.commitSha, prNumber: result.prNumber, prUrl: result.prUrl };
});
