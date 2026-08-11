import { logger } from '../../config/logger.js';
import { closePool } from '../pool.js';
import { migrateUp, migrationStatus } from '../migrator.js';

const command = process.argv[2] ?? 'up';

async function main(): Promise<void> {
  switch (command) {
    case 'up': {
      const applied = await migrateUp();
      logger.info(
        applied.length ? { applied } : {},
        applied.length ? `Applied ${applied.length} migration(s)` : 'Database already up to date',
      );
      break;
    }
    case 'status': {
      const status = await migrationStatus();
      for (const entry of status) {
        const mark = entry.applied ? '✔' : '·';
        const when = entry.appliedAt ? entry.appliedAt.toISOString() : 'pending';
        process.stdout.write(`${mark} ${entry.name.padEnd(46)} ${when}\n`);
      }
      break;
    }
    default:
      throw new Error(`Unknown command "${command}". Expected "up" or "status".`);
  }
}

main()
  .then(() => closePool())
  .then(() => process.exit(0))
  .catch(async (error: unknown) => {
    logger.error({ err: error }, 'Migration command failed');
    await closePool().catch(() => undefined);
    process.exit(1);
  });
