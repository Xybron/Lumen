/** Failure text written for operators passes through unchanged. Internal
 * failures (file paths, library or system errors, stack traces) are replaced by
 * a plain explanation, and the raw text is kept as details for support. */
const TECHNICAL = /[A-Za-z]:\\|\/node_modules\/|\\node_modules\\|\b(?:ENOENT|EACCES|EPERM|EBUSY|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE)\b|\b(?:TypeError|ReferenceError|RangeError|SyntaxError)\b|Invalid factory url|Cannot read propert|is not a function|\bundefined\b|\bnull\b|\n\s+at\s|^\w*Error:/;

export interface DescribedError { message: string; details: string }

export function describeError(cause: unknown, fallback: string): DescribedError {
  const raw = (cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '').trim();
  if (!raw) return { message: fallback, details: '' };
  return TECHNICAL.test(raw) ? { message: fallback, details: raw } : { message: raw, details: '' };
}

export function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
}
