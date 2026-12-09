import { BranchModule } from '../../src/modules/branch/BranchModule.js';
import { BranchSafetyGuard } from '../../src/modules/branch/guards/BranchSafetyGuard.js';
import { getHandler } from '../../src/modules/branch/http.js';

export default getHandler(async (query) => {
  const mod = await BranchModule.create();
  const { limit } = mod.guard.validate(BranchSafetyGuard.schemas.logs, query);
  return { logs: await mod.audit.getRecentLogs(limit ?? 20) };
});
