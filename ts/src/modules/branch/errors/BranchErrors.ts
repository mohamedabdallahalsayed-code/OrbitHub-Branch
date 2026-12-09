export abstract class BranchModuleError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  protected constructor(code: string, statusCode: number, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  public toJSON(): { error: { code: string; message: string } } {
    return { error: { code: this.code, message: this.message } };
  }
}

/** 403: any path inside .github/ (workflows, CODEOWNERS...) or a secrets file being written. */
export class ProtectedPathError extends BranchModuleError {
  constructor(path: string) {
    super('PROTECTED_PATH', 403, `Path "${path}" is protected: .github/ and secret files are never written.`);
  }
}

/** 403: force updates / non fast-forward ref moves. */
export class ForceUpdateError extends BranchModuleError {
  constructor() {
    super('FORCE_NOT_ALLOWED', 403, 'Force updates are never allowed.');
  }
}

/** 422: deleting something that is not junk or a committed .env file. */
export class UnsafeDeleteError extends BranchModuleError {
  constructor(path: string) {
    super('UNSAFE_DELETE', 422, `Refusing to delete "${path}": only junk files and committed .env files can be deleted.`);
  }
}

/** 409: the base branch moved after the user previewed the plan. */
export class StaleBaseError extends BranchModuleError {
  constructor() {
    super('BASE_CHANGED', 409, 'The base branch changed since the preview. Preview again before creating the pull request.');
  }
}

/** 409: truncated tree or nothing to change. */
export class PlanNotExecutableError extends BranchModuleError {
  constructor(blockers: string[]) {
    super('PLAN_NOT_EXECUTABLE', 409, `This plan cannot be executed: ${blockers.join(', ')}.`);
  }
}

/** 409: deleting the branch would destroy work, or would not undo anything. */
export class RollbackNotPossibleError extends BranchModuleError {
  constructor(reason: string) {
    super('ROLLBACK_NOT_POSSIBLE', 409, `Rollback refused: ${reason}`);
  }
}

/** 503: the audit log is required but its database cannot be used. */
export class AuditUnavailableError extends BranchModuleError {
  constructor(reason: string) {
    super('AUDIT_UNAVAILABLE', 503, `Audit log unavailable: ${reason}`);
  }
}

/** 500: the server is missing a setting. Messages name the setting, never its value. */
export class ConfigurationError extends BranchModuleError {
  constructor(message: string) {
    super('CONFIGURATION_ERROR', 500, message);
  }
}

/** 403: attempt to write to / delete main or master. */
export class ProtectedBranchError extends BranchModuleError {
  constructor(branchName: string) {
    super(
      'PROTECTED_BRANCH',
      403,
      `Branch "${branchName}" is not allowed. OrbitHub only writes to refs/heads/orbithub/*, never to main/master.`,
    );
  }
}

/** 422: operation tries to move a source code file. */
export class UnsafeCodeMoveError extends BranchModuleError {
  constructor(path: string) {
    super(
      'UNSAFE_CODE_MOVE',
      422,
      `Refusing to move source code file "${path}": code files stay in place to avoid breaking imports.`,
    );
  }
}

/** 400: Zod validation failure. */
export class BranchValidationError extends BranchModuleError {
  public readonly issues: string[];

  constructor(issues: string[]) {
    super('VALIDATION_ERROR', 400, `Invalid input: ${issues.join('; ')}`);
    this.issues = issues;
  }
}

/** 502: wraps Octokit / GitHub failures. Never carries tokens or keys. */
export class GitHubApiExecutionError extends BranchModuleError {
  constructor(step: string, cause?: unknown) {
    super('GITHUB_API_ERROR', 502, `GitHub API failed at step "${step}": ${GitHubApiExecutionError.safeMessage(cause)}`);
  }

  private static safeMessage(cause: unknown): string {
    const raw = cause instanceof Error ? cause.message : String(cause ?? 'unknown error');
    return raw
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted-key]')
      .replace(/\b(ghs|ghp|gho|ghu|github_pat)_[A-Za-z0-9_]+/g, '[redacted-token]')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
      .slice(0, 300);
  }
}

/** The C++ core refused the request; its code and HTTP status are passed through unchanged. */
export class CoreRejectedError extends BranchModuleError {
  constructor(code: string, statusCode: number, message: string) {
    super(code, statusCode, message);
  }
}

/** 502: the C++ core could not be started or returned something that is not the agreed contract. */
export class CoreUnavailableError extends BranchModuleError {
  constructor(detail: string) {
    super('CORE_UNAVAILABLE', 502, `The analysis core failed: ${detail}`);
  }
}
