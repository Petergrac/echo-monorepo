import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import * as Sentry from '@sentry/nestjs';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    //* 1.If it's already an HttpException with a structured response, let it through
    if (exception instanceof HttpException) {
      const errorResponse = exception.getResponse();

      //* 2.For Arcjet errors, they're already formatted by the guard - just add timestamp/path
      if (typeof errorResponse === 'object' && errorResponse !== null) {
        return response.status(status).json({
          ...errorResponse,
          timestamp: new Date().toISOString(),
          path: request.url,
        });
      }
      //* 3.For other HttpExceptions
      return response.status(status).json({
        timestamp: new Date().toISOString(),
        path: request.url,
        statusCode: status,
        message: errorResponse,
      });
    }

    //* 4.Handle unknown errors — these are bugs, not client mistakes, so they must
    //*   be observable server-side even though the client only gets a generic 500.
    //*   Sentry capture lives here (not a separate SentryGlobalFilter — see git
    //*   history) so only real bugs are reported, not expected 4xx (BOT/rate-limit)
    //*   HttpExceptions above, and so there's exactly one global filter sending
    //*   exactly one response per request.
    Sentry.captureException(exception);
    const stack = exception instanceof Error ? exception.stack : exception;
    this.logger.error(
      `Unhandled exception on ${request.method} ${request.url}`,
      stack,
    );

    response.status(status).json({
      timestamp: new Date().toISOString(),
      path: request.url,
      statusCode: status,
      message: 'Internal server error',
    });
  }
}
