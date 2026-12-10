import { Injectable, Logger } from '@nestjs/common';

/**
 * Runs work after the response has been sent (e.g. sending a letter), so that the
 * response time does not depend on it. A failure is logged and never reaches the user.
 * `idle()` lets tests wait until everything started so far has finished.
 */
@Injectable()
export class BackgroundService {
  private readonly logger = new Logger(BackgroundService.name);
  private readonly pending = new Set<Promise<void>>();

  run(name: string, task: () => Promise<void>): void {
    const promise: Promise<void> = task()
      .catch((error: unknown) => {
        // Only the error itself: tasks must not put tokens or links in messages.
        this.logger.error(
          `Background task "${name}" failed`,
          error instanceof Error ? error.stack : String(error),
        );
      })
      .finally(() => {
        this.pending.delete(promise);
      });
    this.pending.add(promise);
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }
}
