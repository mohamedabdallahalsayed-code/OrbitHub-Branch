/** Path and name rules used by the guard. They repeat the rules of the C++ core (cpp/src/paths.hpp) and must stay equal. */
export class PathRules {
  /** Relative path with no "." / ".." segments, no empty segments, no backslashes or control characters. */
  public static isValidRepoPath(path: string): boolean {
    if (path.length === 0 || path.length > 1024) return false;
    if (path.startsWith('/') || path.endsWith('/')) return false;
    // eslint-disable-next-line no-control-regex
    if (/[\\\u0000-\u001f\u007f]/.test(path)) return false;
    return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..' && seg.toLowerCase() !== '.git');
  }

  /** Root directory .github, case-insensitive, also written as "./.github/x" or "/.github/x". */
  public static isUnderGithubDir(path: string): boolean {
    let p = path;
    while (p.startsWith('./')) p = p.slice(2);
    p = p.replace(/^\/+/, '');
    return (p.split('/')[0] ?? '').toLowerCase() === '.github';
  }

  /** Git ref name that is safe inside an API URL: no "..", "//", leading dots, odd characters. */
  public static isSafeRefName(name: string): boolean {
    if (name.length === 0 || name.length > 255) return false;
    if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.endsWith('.lock')) return false;
    return name.split('/').every((seg) => seg !== '' && !seg.startsWith('.') && !seg.includes('..') && /^[A-Za-z0-9._-]+$/.test(seg));
  }

  /** owner / repository names; "." and ".." would become path traversal in API URLs. */
  public static isValidOwnerOrRepo(name: string): boolean {
    return /^[A-Za-z0-9._-]{1,100}$/.test(name) && !/^\.+$/.test(name);
  }

  /** Paths whose contents must never be fetched, stored, logged or returned. */
  public static isSensitivePath(path: string): boolean {
    const parts = path.split('/');
    if (parts.slice(0, -1).some((d) => ['.ssh', '.aws', '.gnupg'].includes(d.toLowerCase()))) return true;
    const last = (parts[parts.length - 1] ?? '').toLowerCase();
    if (last === '.env' || last.startsWith('.env.')) return true;
    if (['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks'].some((e) => last.endsWith(e))) return true;
    return ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'credentials', 'credentials.json'].includes(last);
  }

  /** Committed environment file (templates excluded): the gitignore pattern, or null. */
  public static envPattern(path: string): string | null {
    const name = path.split('/').pop() ?? '';
    if (name === '.env') return '.env';
    if (name.startsWith('.env.')) return /\.(example|sample|template|dist)$/.test(name) ? null : '.env.*';
    return null;
  }

  /** Junk (logs, tmp, OS files, node_modules, __pycache__): the gitignore pattern, or null. */
  public static junkPattern(path: string): string | null {
    const segments = path.split('/');
    const name = segments[segments.length - 1] ?? '';
    if (segments.includes('node_modules')) return 'node_modules/';
    if (segments.includes('__pycache__')) return '__pycache__/';
    if (name === '.DS_Store') return '.DS_Store';
    if (name === 'Thumbs.db') return 'Thumbs.db';
    if (name.endsWith('.log')) return '*.log';
    if (name.endsWith('.tmp')) return '*.tmp';
    return null;
  }
}
