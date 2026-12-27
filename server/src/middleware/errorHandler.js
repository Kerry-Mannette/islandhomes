// Converts route and database errors into consistent JSON HTTP responses.
import mongoose from 'mongoose';
import { ZodError } from 'zod';

export function notFound(req, res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  let status = error.statusCode || error.status || 500;
  let message = error.message || 'Internal server error';
  let details = error.details;

  if (error instanceof ZodError) {
    status = 400;
    message = 'Request validation failed';
    details = error.issues.map(({ path, message: issue }) => ({ path: path.join('.'), message: issue }));
  } else if (error instanceof mongoose.Error.ValidationError) {
    status = 400;
    message = 'Database validation failed';
    details = Object.values(error.errors).map(({ path, message: issue }) => ({ path, message: issue }));
  } else if (error instanceof mongoose.Error.CastError) {
    status = 400;
    message = 'Invalid identifier or value';
  } else if (error.code === 11000) {
    status = 409;
    message = 'A record with that value already exists';
  } else if (!error.statusCode && !error.status) {
    message = 'Internal server error';
  }

  if (status >= 500) console.error(error);
  res.status(status).json({
    error: { message, ...(details ? { details } : {}), ...(process.env.NODE_ENV !== 'production' && status >= 500 ? { stack: error.stack } : {}) }
  });
}
// Converts route and database errors into consistent JSON HTTP responses.
