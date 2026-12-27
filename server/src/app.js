// Express application assembly: security middleware, routes, and HTTP error handlers.
import express from 'express';
import mongoose from 'mongoose';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env, isProduction } from './config/env.js';
import { apiLimiter, corsMiddleware, csrfProtection, mongoSanitize } from './middleware/security.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import propertiesRoutes from './routes/properties.js';
import unitsRoutes from './routes/units.js';
import listingRoutes from './routes/listings.js';
import applicationsRoutes from './routes/applications.js';
import leasesRoutes from './routes/leases.js';
import paymentsRoutes from './routes/payments.js';
import maintenanceRoutes from './routes/maintenance.js';
import dashboardRoutes from './routes/dashboard.js';
import tenantsRoutes from './routes/tenants.js';
import notificationsRoutes from './routes/notifications.js';
import favoritesRoutes from './routes/favorites.js';

const app = express();
const apiPrefix = '/api/v1';

app.disable('x-powered-by');
app.set('trust proxy', isProduction ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", 'https://kit.fontawesome.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://ka-f.fontawesome.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      fontSrc: ["'self'", 'data:', 'https://ka-f.fontawesome.com'],
      connectSrc: ["'self'", 'https://kit.fontawesome.com', 'https://ka-f.fontawesome.com', ...env.CLIENT_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean)]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(corsMiddleware);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());
app.use(csrfProtection);
app.use(mongoSanitize());
app.use(apiPrefix, apiLimiter);

app.get(`${apiPrefix}/health`, (_req, res) => {
  res.json({
    status: 'ok',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString()
  });
});
app.use(`${apiPrefix}/auth`, authRoutes);
app.use(`${apiPrefix}/users`, usersRoutes);
app.use(`${apiPrefix}/properties`, propertiesRoutes);
app.use(apiPrefix, unitsRoutes);
app.use(`${apiPrefix}/listings`, listingRoutes);
app.use(`${apiPrefix}/applications`, applicationsRoutes);
app.use(`${apiPrefix}/leases`, leasesRoutes);
app.use(`${apiPrefix}/payments`, paymentsRoutes);
app.use(`${apiPrefix}/maintenance`, maintenanceRoutes);
app.use(`${apiPrefix}/dashboard`, dashboardRoutes);
app.use(`${apiPrefix}/tenants`, tenantsRoutes);
app.use(`${apiPrefix}/notifications`, notificationsRoutes);
app.use(`${apiPrefix}/favorites`, favoritesRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
