// Production process entry point: opens MongoDB and starts the Express listener.
import { env } from './config/env.js';
import { connectDatabase } from './config/database.js';
import { checkOverdueRentNotifications } from './utils/notifications.js';
import app from './app.js';

try {
  await connectDatabase();
  const checkRent = () => checkOverdueRentNotifications()
    .then((count) => {
      if (count > 0) console.log(`Created ${count} overdue rent notification(s)`);
    })
    .catch((error) => console.error('Unable to check overdue rent:', error));
  void checkRent();
  setInterval(checkRent, 60 * 60 * 1000);
  app.listen(env.PORT, () => {
    console.log(`Island Homes API listening on port ${env.PORT}`);
  });
} catch (error) {
  console.error('Unable to start Island Homes API:', error.message);
  process.exitCode = 1;
}
// Production process entry point: opens MongoDB and starts the Express listener.
