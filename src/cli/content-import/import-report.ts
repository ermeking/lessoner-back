import type { Decision } from './content-import.rules';

/** What the import did (or would do). Paths are slugs: `js-basics/first-steps/variables (ru)`. */
export class ImportReport {
  readonly created: string[] = [];
  readonly updated: string[] = [];
  /** Published content that differs from the files and was left alone, because there was no --force. */
  readonly protected: string[] = [];
  /** In the database, but not in the files. The import never deletes anything. */
  readonly orphans: string[] = [];
  unchanged = 0;

  add(decision: Decision, item: string): void {
    if (decision === 'unchanged') this.unchanged += 1;
    else this[decision].push(item);
  }

  format({ dryRun }: { dryRun: boolean }): string {
    const section = (title: string, items: string[]) =>
      items.length === 0
        ? []
        : [`${title}: ${items.length}`, ...items.map((item) => `  ${item}`)];
    return [
      ...(dryRun ? ['Dry run: nothing was written.'] : []),
      ...section('Created', this.created),
      ...section('Updated', this.updated),
      `Unchanged: ${this.unchanged}`,
      ...section(
        'WARNING. Published and changed in the files, skipped (use --force to overwrite)',
        this.protected,
      ),
      ...section('In the database, but not in the files', this.orphans),
    ].join('\n');
  }
}
