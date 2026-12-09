// The agreed JSON contract between this TypeScript side and the C++ core (cpp/). Every answer is validated against it.
import { z } from 'zod';

const ownerRepo = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/).refine((s) => !/^\.+$/.test(s));
const branch = z.string().min(1).max(255);

export const TreeItem = z.object({
  path: z.string().min(1).max(1024),
  mode: z.string().max(8).optional(), // preserved on moves: 100644 | 100755 | 120000
  type: z.enum(['blob', 'tree', 'commit']),
  sha: z.string().max(64).nullable().optional(),
  size: z.number().int().nonnegative().optional(),
});

export const PlanRequest = z.object({
  action: z.enum(['needs', 'plan']),
  owner: ownerRepo,
  repo: ownerRepo,
  baseBranch: branch,
  baseSha: z.string().regex(/^[0-9a-f]{7,64}$/),
  uniqueId: z.string().regex(/^[a-z0-9]{6,16}$/), // supplied by TS (the core has no randomness)
  now: z.number().int().positive(), // unix seconds, supplied by TS (the core has no clock)
  truncated: z.boolean().optional(), // data.truncated from git/trees
  tree: z.array(TreeItem).max(200000),
  files: z.record(z.string(), z.string()).optional(), // text prefetched for the paths returned by "needs"
  options: z
    .object({
      includeSetupScript: z.boolean(),
      includeResultingTree: z.boolean(),
      exclude: z.array(z.string().max(300)).max(500), // op keys, or "gitignore:<pattern>"
    })
    .partial()
    .optional(),
});

const common = { key: z.string(), path: z.string(), reason: z.string() };
export const Operation = z.discriminatedUnion('type', [
  z.object({ ...common, type: z.literal('create'), mode: z.string(), content: z.string() }),
  z.object({ ...common, type: z.literal('update'), before: z.string(), content: z.string() }), // before => diff
  z.object({ ...common, type: z.literal('move'), oldPath: z.string(), sha: z.string(), mode: z.string() }),
  z.object({ ...common, type: z.literal('delete'), sha: z.string().optional(), sensitive: z.boolean() }),
]);
export type Operation = z.infer<typeof Operation>;

export const Suggestion = z.object({
  kind: z.enum(['keep_in_place', 'suggest_move']),
  paths: z.array(z.string()),
  target: z.string().optional(),
  reason: z.string(),
});

export const Plan = z.object({
  owner: z.string(),
  repo: z.string(),
  baseBranch: z.string(),
  baseSha: z.string(),
  proposedBranchName: z.string().regex(/^orbithub\/cleanup-\d{8}-[a-z0-9]{6,16}$/),
  executable: z.boolean(), // false => TS must not write (truncated tree, nothing to change)
  blockers: z.array(z.string()),
  detectedStack: z.array(z.string()),
  operations: z.array(Operation),
  suggestions: z.array(Suggestion), // never executed automatically
  gitignorePatterns: z.array(z.string()),
  warnings: z.array(z.string()),
  summary: z.object({
    createdCount: z.number().int(),
    movedCount: z.number().int(),
    updatedCount: z.number().int(),
    deletedCount: z.number().int(),
    gitignoreEntriesCount: z.number().int(),
    keptInPlaceCount: z.number().int(),
    suggestionCount: z.number().int(),
  }),
  resultingTree: z.array(z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: z.string() })).optional(),
});

export const GuardRequest = z.object({
  action: z.literal('guard'),
  targetBranch: z.string(),
  force: z.boolean().optional(),
  operations: z.array(z.record(z.string(), z.unknown())).max(6000),
});

const base = { contractVersion: z.literal(1) };
export const AnalyzeResponse = z.discriminatedUnion('status', [
  // "ok" carries: plan (action "plan"), paths (action "needs"), or nothing (action "guard").
  z.object({ ...base, status: z.literal('ok'), plan: Plan.optional(), paths: z.array(z.string()).optional() }),
  z.object({ ...base, status: z.literal('needs_files'), paths: z.array(z.string()) }),
  z.object({
    ...base,
    status: z.literal('error'),
    error: z.object({
      code: z.enum([
        'VALIDATION_ERROR',
        'PROTECTED_BRANCH',
        'PROTECTED_PATH',
        'FORCE_NOT_ALLOWED',
        'UNSAFE_CODE_MOVE',
        'UNSAFE_DELETE',
        'INTERNAL_ERROR',
      ]),
      message: z.string(),
      httpStatus: z.number().int(),
    }),
  }),
]);
export type AnalyzeResponse = z.infer<typeof AnalyzeResponse>;

export type Plan = z.infer<typeof Plan>;
