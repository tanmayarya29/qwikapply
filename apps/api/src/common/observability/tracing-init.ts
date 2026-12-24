/**
 * Side-effect module: import FIRST in main.ts and worker.ts so OpenTelemetry can patch http/express/ioredis before
 * they are loaded. It reads the env files itself because ConfigModule has not run yet at this point.
 */
import * as dotenv from 'dotenv';
import { resolveRole } from '../process-role';
import { startTracing } from './tracing';

for (const file of ['.env', '../../.env']) dotenv.config({ path: file, quiet: true });

let role: ReturnType<typeof resolveRole> = 'all';
try {
  role = resolveRole();
} catch {
  // an invalid ROLE is reported properly by env validation
}
startTracing(role);
