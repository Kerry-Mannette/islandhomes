import { env } from './config/env.js';
import { connectDatabase } from './config/database.js';
import app from './app.js';

try {
  await connectDatabase();
  app.listen(env.PORT, () => {
    console.log(`Island Homes API listening on port ${env.PORT}`);
  });
} catch (error) {
  console.error('Unable to start Island Homes API:', error.message);
  process.exitCode = 1;
}
