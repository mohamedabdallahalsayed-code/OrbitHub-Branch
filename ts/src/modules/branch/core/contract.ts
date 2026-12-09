// The JSON contract with the C++ core (cpp/src/analyze.hpp). Every answer is validated against it.
import { z } from 'zod';

export interface CoreRequest {
  action: 'plan';
  owner: string;
  repo: string;
  baseBranch: string;
  baseSha: string;
  /** The core has no clock and no randomness, so TypeScript supplies both. */
  uniqueId: string;
  now: number;
  truncated: boolean;
  tree: Array<{ path: string; mode: string; type: string; sha: string; size: number }>;
  /** Text of the files the core asked for with "needs_files". */
  files: Record<string, string>;
  options: { exclude: string[] };
}

const common = { key: z.string(), path: z.string(), reason: z.string() };
export const Operation = z.discriminatedUnion('type', [
  z.object({ ...common, type: z.literal('create'), mode: z.string(), content: z.string() }),
  z.object({ ...common, type: z.literal('update'), mode: z.string(), before: z.string(), content: z.string() }),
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
  executable: z.boolean(), // false => nothing may be written (truncated tree, nothing to change)
  blockers: z.array(z.string()),
  detectedStack: z.array(z.string()),
  operations: z.array(Operation),
  suggestions: z.array(Suggestion), // never executed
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
});
export type Plan = z.infer<typeof Plan>;

const base = { contractVersion: z.literal(1) };
export const AnalyzeResponse = z.discriminatedUnion('status', [
  // "ok" carries a plan for action "plan" and nothing for action "guard".
  z.object({ ...base, status: z.literal('ok'), plan: Plan.optional() }),
  z.object({ ...base, status: z.literal('needs_files'), paths: z.array(z.string()) }),
  z.object({
    ...base,
    status: z.literal('error'),
    error: z.object({ code: z.string(), message: z.string(), httpStatus: z.number().int().min(400).max(599) }),
  }),
]);
export type AnalyzeResponse = z.infer<typeof AnalyzeResponse>;
