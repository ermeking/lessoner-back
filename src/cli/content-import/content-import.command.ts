import { Command, CommandRunner, Option } from 'nest-commander';
import { ContentValidationError } from './content-files';
import {
  ContentImportService,
  type ImportOptions,
  UnknownCourseError,
} from './content-import.service';

@Command({
  name: 'content:import',
  arguments: '<path>',
  description: 'Import courses from a copy of edu-content',
  options: { isDefault: true },
})
export class ContentImportCommand extends CommandRunner {
  constructor(private readonly service: ContentImportService) {
    super();
  }

  async run([path]: string[], options: ImportOptions): Promise<void> {
    try {
      const report = await this.service.import(path, options);
      console.log(report.format({ dryRun: options.dryRun ?? false }));
    } catch (error) {
      if (
        !(error instanceof ContentValidationError) &&
        !(error instanceof UnknownCourseError)
      ) {
        throw error;
      }
      console.error(`Nothing was imported.\n${error.message}`);
      process.exitCode = 1;
    }
  }

  @Option({
    flags: '--course <slug>',
    description: 'only this course, without tracks',
  })
  parseCourse(value: string): string {
    return value;
  }

  @Option({ flags: '--dry-run', description: 'show the report, write nothing' })
  parseDryRun(): boolean {
    return true;
  }

  @Option({ flags: '--force', description: 'overwrite published content too' })
  parseForce(): boolean {
    return true;
  }
}
