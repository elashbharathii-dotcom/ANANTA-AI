import type { FastifyError, FastifyInstance } from 'fastify';

/**
 * Registers a deterministic global Fastify error handler that preserves
 * client validation/rate-limit codes (4xx) while sanitizing internal 5xx
 * details in production so stack traces or SQL diagnostics are never exposed.
 */
export function registerGlobalErrorHandler(
  app: FastifyInstance,
  isProduction: boolean,
): void {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const statusCode =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;

    req.log.error(
      {
        err: isProduction ? { message: err.message, code: err.code } : err,
        method: req.method,
        url: req.url,
        statusCode,
      },
      'Request error handled by global error handler',
    );

    if (statusCode === 429) {
      return reply.code(429).send({
        error: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please slow down and retry shortly.',
      });
    }

    if (statusCode >= 500 && isProduction) {
      return reply.code(statusCode).send({
        error: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal server error occurred.',
      });
    }

    return reply.code(statusCode).send({
      error: err.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_FAILED'),
      message: err.message || 'Request failed.',
    });
  });
}
