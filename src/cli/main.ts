import { CommandFactory } from 'nest-commander';
import { ContentImportModule } from './content-import/content-import.module';

CommandFactory.run(ContentImportModule, {
  logger: ['warn', 'error'],
  errorHandler: (error) => {
    // Commander has already printed its own message for wrong arguments and --help.
    const exitCode = (error as { exitCode?: number }).exitCode;
    process.exit(exitCode ?? 1);
  },
  serviceErrorHandler: (error) => {
    console.error(error);
    process.exit(1);
  },
}).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
