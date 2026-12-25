import { createHash } from 'node:crypto';
import type { TranslationStatus } from '../../generated/prisma/client.js';

/** What the import does with one text (or the code of an exercise). */
export type Decision = 'created' | 'updated' | 'unchanged' | 'protected';

/** Fingerprint of what the files say. Key order does not matter, undefined equals a missing key. */
export function contentHash(data: object): string {
  const entries = Object.entries(data as Record<string, unknown>)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

/**
 * The stored hash is the hash of the files at the last import, so an edit made in the admin panel
 * is not undone until the file itself changes. Published content changes only with --force.
 */
export function decide(
  existing: { contentHash: string | null; isPublished: boolean } | null,
  hash: string,
  force: boolean,
): Decision {
  if (!existing) return 'created';
  if (existing.contentHash === hash) return 'unchanged';
  return existing.isPublished && !force ? 'protected' : 'updated';
}

/** A changed text goes back to review; a published one is overwritten only by --force and stays live. */
export function statusAfterImport(
  current: TranslationStatus | null,
): TranslationStatus {
  return current === 'PUBLISHED' ? 'PUBLISHED' : 'REVIEW';
}

/** `flow.svg` → `flow-1a2b3c4d.svg`: a changed picture gets a new address, so caches never lie. */
export function mediaFileName(name: string, content: Uint8Array): string {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 8);
  const dot = name.lastIndexOf('.');
  return `${name.slice(0, dot)}-${hash}${name.slice(dot).toLowerCase()}`;
}

const ASSET_LINK = /(\]\(\s*|^ {0,3}\[[^\]]+\]:\s*)\.\/assets\/([\w.-]+)/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Replaces `./assets/<file>` in links and images. `toUrl` returns null for a file that does not
 * exist: such a link is left as it is. Code blocks are not touched.
 */
export function rewriteAssetLinks(
  markdown: string,
  toUrl: (file: string) => string | null,
): string {
  let fence: string | null = null;
  return markdown
    .split('\n')
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
          fence = null;
        }
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      return line.replace(ASSET_LINK, (match, before: string, file: string) => {
        const url = toUrl(file);
        return url === null ? match : before + url;
      });
    })
    .join('\n');
}
