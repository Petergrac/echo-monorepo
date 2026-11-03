import {
  Controller,
  Post,
  Get,
  Body,
  Req,
  Res,
  Query,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBody,
  ApiQuery,
  ApiBearerAuth,
  ApiExcludeEndpoint,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { EmailTokenType } from './entities/email-token.entity';
import { MailService } from '../../common/mailer/mail.service';
import { CreateUserDto } from './dto/create-user.dto';
import { LoginDto } from './dto/LoginDto.dto';
import {
  RequestPasswordResetDto,
  ResetPasswordDto,
} from './dto/update-user.dto';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { randomUUID } from 'crypto';
import { RedisService } from '../../common/redis/redis.service';
import { Audit } from '../../common/decorators/audit.decorator';
import { AuditAction, AuditResource } from '../../common/enums/audit.enums';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly tokenService: TokenService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * * Flags for the auth token cookies.
   *
   * Production is HTTPS end to end (Vercel -> CloudFront), so `Secure` is fine
   * and the access token can be `SameSite=None`. Local dev is served over plain
   * HTTP: browsers discard `Secure` cookies on any http origin except
   * `localhost` (which they treat as trustworthy), and reject `SameSite=None`
   * outright without `Secure`. That is why signing in on the laptop worked but
   * a phone hitting the LAN IP stayed stuck on /login — the tokens were handed
   * out and then thrown away.
   */
  private authCookieOptions(
    maxAge: number,
    sameSite: 'none' | 'strict',
  ): CookieOptions {
    const isProduction = process.env.NODE_ENV === 'production';
    return {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? sameSite : 'lax',
      maxAge,
      path: '/',
    };
  }

  /**
   ** Sign up a new user
   */
  @ApiOperation({
    summary: 'Register a new user',
    description:
      'Creates a new user account, sends verification email, and returns authentication tokens',
  })
  @ApiResponse({
    status: 201,
    description: 'User successfully registered',
    headers: {
      'Set-Cookie': {
        description:
          'Sets HttpOnly cookies with access_token and refresh_token',
        schema: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  @ApiResponse({ status: 409, description: 'Email or username already exists' })
  @ApiBody({ type: CreateUserDto })
  @Post('signup')
  async signup(
    @Body() dto: CreateUserDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip = req.ip;
    const userAgent = req.get('user-agent') ?? undefined;

    const response = await this.authService.signup(dto, ip, userAgent);

    if (response) {
      //* Refresh token cookie
      res.cookie(
        'refresh_token',
        response.refreshToken,
        this.authCookieOptions(
          response.refreshExpiresAt.getTime() - Date.now(),
          'strict',
        ),
      );

      //* Access token cookie
      res.cookie(
        'access_token',
        response.accessToken,
        this.authCookieOptions(1000 * 60 * 15, 'none'),
      );

      return { message: 'Signup Complete', access_token: response.accessToken };
    }
  }

  /**
   ** Login user
   */
  @ApiOperation({
    summary: 'User login',
    description: 'Authenticate user with email/username and password',
  })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    headers: {
      'Set-Cookie': {
        description:
          'Sets HttpOnly cookies with access_token (15min) and refresh_token (7days)',
        schema: { type: 'string' },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid credentials or request format',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid credentials',
  })
  @ApiResponse({ status: 429, description: 'Too many login attempts' })
  @ApiBody({ type: LoginDto })
  @Throttle({ default: { ttl: 6000, limit: 3 } })
  @HttpCode(HttpStatus.OK)
  //* Same route/status codes as a raw 401/403 don't distinguish "bad password" from
  //* "banned account" on their own, but AuthService throws distinct exceptions for
  //* each — resolve the audit action from the resulting status code.
  @Audit({
    resource: AuditResource.AUTH,
    action: (ctx) => {
      if (ctx.success) return AuditAction.LOGIN;
      if (ctx.statusCode === 403) return AuditAction.BANNED_LOGIN_ATTEMPT;
      return AuditAction.FAILED_LOGIN;
    },
  })
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!dto.email && !dto.username) {
      throw new BadRequestException(
        'Either email or username must be provided',
      );
    }
    if (dto.email && dto.username) {
      throw new BadRequestException(
        'Provide either email or username, not both',
      );
    }

    const ip = req.ip;
    const userAgent = req.get('user-agent') ?? undefined;

    const { accessToken, refreshToken, refreshExpiresAt } =
      await this.authService.login(dto, ip, userAgent);
    res.cookie(
      'refresh_token',
      refreshToken,
      this.authCookieOptions(refreshExpiresAt.getTime() - Date.now(), 'strict'),
    );
    res.cookie(
      'access_token',
      accessToken,
      this.authCookieOptions(1000 * 60 * 15, 'none'),
    );
    return { message: 'Login Successfully', access_token: accessToken };
  }

  /**
   ** Refresh authentication tokens
   */
  @ApiOperation({
    summary: 'Refresh authentication tokens',
    description: 'Uses refresh token to get new access and refresh tokens',
  })
  @ApiResponse({
    status: 200,
    description: 'Tokens refreshed successfully',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        message: { type: 'string', example: 'Token rotated' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'No refresh token provided or invalid token',
  })
  @ApiResponse({ status: 403, description: 'Refresh token invalid or expired' })
  @ApiQuery({
    name: 'refresh_token',
    required: false,
    description: 'Refresh token (can also be sent in cookies)',
  })
  @HttpCode(HttpStatus.OK)
  //* REUSED_REFRESH_TOKEN and SUSPICIOUS_ACTIVITY both throw a 403 (TokenService) —
  //* only the thrown message tells them apart.
  @Audit({
    resource: AuditResource.AUTH,
    action: (ctx) => {
      if (ctx.success) return AuditAction.REFRESH_TOKEN_ROTATED;
      const message = ctx.error instanceof Error ? ctx.error.message : '';
      return message.includes('has been used')
        ? AuditAction.SUSPICIOUS_ACTIVITY
        : AuditAction.REUSED_REFRESH_TOKEN;
    },
  })
  @Get('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const getRefreshToken = (req: Request): string | undefined => {
      //* Check cookies with type guard
      if (
        req.cookies &&
        typeof req.cookies === 'object' &&
        'refresh_token' in req.cookies
      ) {
        return String(req.cookies.refresh_token);
      }

      //* Check body with type guard
      if (
        req.body &&
        typeof req.body === 'object' &&
        'refreshToken' in req.body
      ) {
        return String(req.body.refreshToken);
      }

      return undefined;
    };

    const refreshToken = getRefreshToken(req);
    if (!refreshToken) {
      //! Unauthorized if no refresh token provided.
      //* `res` is passthrough — set the status and return a plain value for
      //* Nest to serialize. Calling `res.json(...)` here directly and
      //* returning its result (the raw Response object, since `.json()`
      //* returns `this`) made Nest's passthrough pipeline try to serialize
      //* that circular object too, crashing with "Converting circular
      //* structure to JSON" followed by ERR_HTTP_HEADERS_SENT.
      res.status(401);
      return { message: 'No refresh token provided' };
    }

    const ip = req.ip;
    const userAgent = req.get('user-agent') ?? undefined;
    const {
      token: newRefreshToken,
      expiresAt,
      userId,
      role,
      isBanned,
      isModerator,
    } = await this.tokenService.rotateRefreshToken(refreshToken, ip, userAgent);

    const accessToken = await this.tokenService.createAccessToken(
      userId,
      role,
      isBanned,
      isModerator,
    );

    res.cookie(
      'refresh_token',
      newRefreshToken,
      this.authCookieOptions(expiresAt.getTime() - Date.now(), 'strict'),
    );
    //* Access token cookie
    res.cookie(
      'access_token',
      accessToken,
      this.authCookieOptions(1000 * 60 * 15, 'none'),
    );
    return {
      success: true,
      message: 'Token rotated',
      access_token: accessToken,
    };
  }

  /**
   ** Logout current device
   */
  @ApiOperation({
    summary: 'Logout from current device',
    description: 'Revokes refresh token for current session and clears cookies',
  })
  @ApiResponse({
    status: 204,
    description: 'Logout successful',
    headers: {
      'Set-Cookie': {
        description: 'Clears authentication cookies',
        schema: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'No valid session found' })
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = (req.cookies as { refresh_token: string | undefined })
      .refresh_token;
    if (refreshToken) {
      await this.tokenService.revokeRefreshToken(refreshToken);
    }

    //* Clear both cookies even when there is no refresh token to revoke: a stale
    //* access_token alone keeps the web proxy bouncing /login <-> /feed for its
    //* remaining lifetime. Deletion matches on name + path only, so neither
    //* `secure` nor `sameSite` is repeated here — copying `sameSite: 'none'`
    //* without `secure` makes browsers reject the whole Set-Cookie (SameSite=None
    //* requires Secure), which is what left the access token behind before.
    res.clearCookie('refresh_token', { httpOnly: true, path: '/' });
    res.clearCookie('access_token', { httpOnly: true, path: '/' });

    return { success: true, message: 'Logged out successfully' };
  }

  /**
   * Logout from all devices
   */
  @ApiOperation({
    summary: 'Logout from all devices',
    description: 'Revokes all refresh tokens for the user across all devices',
  })
  @ApiResponse({
    status: 204,
    description: 'Logged out from all devices successfully',
    headers: {
      'Set-Cookie': {
        description: 'Clears authentication cookies',
        schema: { type: 'string' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Valid access token required',
  })
  @ApiBearerAuth('access_token')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  @Post('logout-all')
  async logoutAll(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const { userId } = req.user as { userId: string };
      await this.tokenService.revokeAllForUser(userId);
      //* Same clearing rules as `logout` — see the note there.
      res.clearCookie('refresh_token', { httpOnly: true, path: '/' });
      res.clearCookie('access_token', { httpOnly: true, path: '/' });
      return { success: true, message: 'Logged out on all logged in devices' };
    } catch (error) {
      console.log(error);
      throw error;
    }
  }

  /**
   * Mint a short-lived, single-use WebSocket connection ticket.
   *
   * Keeps the JWT out of client JS entirely for socket auth (CLAUDE.md §7): the
   * client calls this (httpOnly access_token cookie authenticates it), then
   * hands the opaque ticket to the gateway handshake, which consumes it via
   * Redis GETDEL so it can never be replayed.
   */
  @ApiOperation({
    summary: 'Mint a WebSocket connection ticket',
    description:
      'Issues a random, single-use, 45-second ticket for authenticating the Socket.IO handshake. Requires a valid access_token cookie.',
  })
  @ApiResponse({ status: 200, description: 'Ticket minted' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiBearerAuth('access_token')
  @Throttle({ default: { ttl: 10000, limit: 10 } })
  @UseGuards(JwtAuthGuard)
  @Get('ws-ticket')
  async getWsTicket(@Req() req: Request) {
    const { userId } = req.user as { userId: string };
    const ticket = randomUUID();
    await this.redisService.set(
      `ticket:${ticket}`,
      JSON.stringify({ userId }),
      45,
    );
    return { ticket };
  }

  /**
   ** Request password reset
   */
  @ApiOperation({
    summary: 'Request password reset',
    description:
      'Sends password reset email to the provided email address if it exists',
  })
  @ApiResponse({
    status: 200,
    description: 'If email exists, reset link has been sent',
    schema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          example: 'If that email exists, a reset link has been sent.',
        },
      },
    },
  })
  @ApiBody({ type: RequestPasswordResetDto })
  @Post('request-password-reset')
  async requestPasswordReset(@Body() dto: RequestPasswordResetDto) {
    //! Always respond with generic message to prevent email enumeration
    await this.authService.generatePasswordResetToken(dto.email);
    return { message: 'If that email exists, a reset link has been sent.' };
  }

  /**
   ** Reset password
   */
  @ApiOperation({
    summary: 'Reset password with token',
    description: 'Reset user password using token from email',
  })
  @ApiResponse({
    status: 200,
    description: 'Password reset successful',
    schema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          example: 'Password has been reset successfully.',
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid or missing token' })
  @ApiResponse({ status: 403, description: 'Invalid or expired token' })
  @ApiBody({ type: ResetPasswordDto })
  @ApiQuery({
    name: 'token',
    required: false,
    description: 'Password reset token (can also be sent in body)',
  })
  @Post('reset-password')
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Query('token') token: string,
  ) {
    if (dto.token || token) {
      const overallToken = dto.token || token;
      await this.authService.resetPasswordWithToken(
        overallToken,
        dto.newPassword,
      );
      return { message: 'Password has been reset successfully.' };
    }
    return { message: 'A valid token sent to your email is needed' };
  }

  /**
   ** Verify email
   */
  @ApiOperation({
    summary: 'Verify email address',
    description: 'Verify email using token sent to email',
  })
  @ApiResponse({
    status: 200,
    description: 'Email verified successfully',
    schema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          example: 'Email verified successfully.',
        },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired token' })
  @ApiQuery({
    name: 'token',
    required: true,
    description: 'Email verification token from email',
  })
  @Get('verify-email')
  async verifyEmail(@Req() req: Request, @Query('token') token: string) {
    const ip = req.ip;
    const userAgent = req.get('user-agent');
    await this.tokenService.verifyEmailToken(
      token,
      EmailTokenType.VERIFY,
      ip,
      userAgent,
    );
    return { message: 'Email verified successfully.' };
  }
}

/**
 ** Email test controller (for development only)
 */
@ApiTags('Testing')
@Controller('email')
export class MailTestController {
  constructor(private readonly mailer: MailService) {}

  @ApiExcludeEndpoint()
  @Get('test')
  async sendTest(@Query('to') to: string) {
    await this.mailer.sendVerificationEmail(to, 'lksdflksdajflksda', 'Peter');
    return { message: `Test Email sent to ${to}` };
  }
}
