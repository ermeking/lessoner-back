import { Command, CommandRunner, Option } from 'nest-commander';
import { Locale } from '../../generated/prisma/client.js';
import {
  ContentPublishService,
  NothingToPublishError,
} from './content-publish.service';

@Command({
  name: 'publish',
  arguments: '<course>',
  description: 'Publish everything that waits for review in a course',
})
export class ContentPublishCommand extends CommandRunner {
  constructor(private readonly service: ContentPublishService) {
    super();
  }

  async run([slug]: string[], options: { locale?: Locale }): Promise<void> {
    try {
      const { translations, tracks } = await this.service.publish(
        slug,
        options.locale ?? 'ru',
      );
      console.log(`Published "${slug}": ${translations} texts.`);
      if (tracks.length > 0) {
        console.log(`Now visible tracks: ${tracks.join(', ')}.`);
      }
    } catch (error) {
      if (!(error instanceof NothingToPublishError)) throw error;
      console.error(error.message);
      process.exitCode = 1;
    }
  }

  @Option({ flags: '--locale <locale>', description: 'ru (default), ky or en' })
  parseLocale(value: string): Locale {
    if (!(value in Locale)) throw new Error(`Unknown language: ${value}`);
    return value as Locale;
  }
}
