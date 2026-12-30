/**
 * Fit a unified diff into the review prompt budget.
 *
 * Noisy paths (lockfiles, build output, minified assets, binaries) are omitted
 * before the character cap is applied. Remaining files are kept whole, in
 * order, and a file that does not fit is dropped instead of sliced mid-hunk.
 * A single file larger than the budget is cut on a line boundary.
 */

export interface DiffBudgetResult {
  diff: string;
  reviewable: boolean;
  originalLength: number;
  omittedPaths: string[];
  droppedPaths: string[];
  truncatedPaths: string[];
}

const NOISY_PATH = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|npm-shrinkwrap\.json|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|go\.sum)$/i,
  /(^|\/)(node_modules|dist|build|out|coverage|\.next)\//i,
  /\.(min\.js|min\.css|map|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf|mp4|zip|gz|snap)$/i,
  /\.generated\./i,
  /\.g\.ts$/i,
];

export function compactDiff(diff: string, maxChars: number): DiffBudgetResult {
  const limit = normalizeLimit(maxChars);
  const originalLength = diff.length;
  const sections = splitDiff(diff);
  const kept: string[] = [];
  const omittedPaths: string[] = [];

  for (const section of sections) {
    const filePath = pathOf(section);
    if (filePath && (isNoisyPath(filePath) || isBinarySection(section))) {
      omittedPaths.push(filePath);
      continue;
    }
    kept.push(section);
  }

  const droppedPaths: string[] = [];
  const truncatedPaths: string[] = [];
  const fitted: string[] = [];
  let used = 0;

  for (const section of kept) {
    const filePath = pathOf(section);
    if (used + section.length <= limit) {
      fitted.push(section);
      used += section.length;
      continue;
    }
    if (fitted.length === 0) {
      const truncated = truncateOnLine(section, limit);
      if (truncated.length > 0) {
        fitted.push(truncated);
        used += truncated.length;
        if (filePath) {
          truncatedPaths.push(filePath);
        }
      } else if (filePath) {
        droppedPaths.push(filePath);
      }
      continue;
    }
    if (filePath) {
      droppedPaths.push(filePath);
    }
  }

  let note = formatNote(limit, omittedPaths, droppedPaths, truncatedPaths);
  while (note && fitted.length > 1 && fitted.join('').length + note.length > limit) {
    const removed = fitted.pop();
    const removedPath = removed ? pathOf(removed) : undefined;
    if (removedPath) {
      droppedPaths.push(removedPath);
    }
    note = formatNote(limit, omittedPaths, droppedPaths, truncatedPaths);
  }

  let body = fitted.join('');
  if (note && body.length + note.length > limit) {
    body = truncateOnLine(body, Math.max(0, limit - note.length));
    if (truncatedPaths.length === 0) {
      const onlyPath = pathOf(fitted[0] ?? '');
      if (onlyPath) {
        truncatedPaths.push(onlyPath);
        note = formatNote(limit, omittedPaths, droppedPaths, truncatedPaths);
        if (body.length + note.length > limit) {
          body = truncateOnLine(body, Math.max(0, limit - note.length));
        }
      }
    }
  }

  const combined = `${body}${note}`;
  return {
    diff: combined.length > limit ? combined.slice(0, limit) : combined,
    reviewable: body.trim().length > 0,
    originalLength,
    omittedPaths,
    droppedPaths,
    truncatedPaths,
  };
}

export function describeDiffBudget(result: DiffBudgetResult): string | undefined {
  if (result.omittedPaths.length === 0 && result.droppedPaths.length === 0 && result.truncatedPaths.length === 0) {
    return undefined;
  }
  return `[info] Diff budget ${result.originalLength} -> ${result.diff.length} chars; omitted ${result.omittedPaths.length}, dropped ${result.droppedPaths.length}, truncated ${result.truncatedPaths.length}.`;
}

function normalizeLimit(maxChars: number): number {
  if (!Number.isFinite(maxChars) || maxChars <= 0) {
    return 50_000;
  }
  return Math.floor(maxChars);
}

function splitDiff(diff: string): string[] {
  if (!diff.includes('diff --git ')) {
    return diff.trim() ? [diff] : [];
  }
  return diff.split(/(?=^diff --git )/m).filter(section => section.trim().length > 0);
}

function pathOf(section: string): string | undefined {
  const match = section.match(/^diff --git a\/(.+?) b\/(.+)$/m);
  return match?.[2];
}

function isNoisyPath(filePath: string): boolean {
  return NOISY_PATH.some(pattern => pattern.test(filePath));
}

function isBinarySection(section: string): boolean {
  return section.includes('\nBinary files ') || section.includes('\nGIT binary patch\n');
}

function truncateOnLine(section: string, budget: number): string {
  if (budget <= 0) {
    return '';
  }
  if (section.length <= budget) {
    return section;
  }
  const cut = section.lastIndexOf('\n', budget);
  const end = cut > 0 ? cut + 1 : budget;
  return section.slice(0, end);
}

function formatNote(
  limit: number,
  omittedPaths: string[],
  droppedPaths: string[],
  truncatedPaths: string[],
): string {
  if (omittedPaths.length === 0 && droppedPaths.length === 0 && truncatedPaths.length === 0) {
    return '';
  }
  const listed = [...omittedPaths, ...droppedPaths, ...truncatedPaths].slice(0, 12);
  const extra = omittedPaths.length + droppedPaths.length + truncatedPaths.length - listed.length;
  const suffix = extra > 0 ? `, +${extra} more` : '';
  return `\n[diff budget] omitted noisy files: ${omittedPaths.length}; dropped to fit ${limit} characters: ${droppedPaths.length}; truncated: ${truncatedPaths.length}. ${listed.join(', ')}${suffix}\n`;
}
