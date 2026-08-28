import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { MoreThan, Repository } from 'typeorm';
import { CreateUserDto } from './dto/create-user.dto';
import * as argon2 from 'argon2';
import { MailService } from '../../common/mailer/mail.service';
import { TokenService } from './token.service';
import { LoginDto } from './dto/LoginDto.dto';
import { EmailToken, EmailTokenType } from './entities/email-token.entity';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly tokenService: TokenService,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(EmailToken)
    private readonly emailRepo: Repository<EmailToken>,
    private readonly mailService: MailService,
  ) {}

  /**
   * TODO ========================= SIGN UP ================
   * @param dto
   * @param ip
   * @param userAgent
   * @returns //? ACCESS TOKEN , REFRESH TOKEN , SAVED USER
   */
  async signup(
    dto: CreateUserDto,
    ip?: string,
    userAgent?: string,
  ): Promise<
    | {
        accessToken: string;
        refreshToken: string;
        refreshExpiresAt: Date;
      }
    | undefined
  > {
    //* 1.Check if user with unique data exists
    const existingUser = await this.userRepo
      .createQueryBuilder('user')
      .where('user.email = :email', { email: dto.email })
      .orWhere('user.username = :username', { username: dto.username })
      .getOne();
    if (existingUser) {
      const fieldTaken =
        existingUser.email === dto.email ? 'email' : 'username';
      throw new ConflictException(`${fieldTaken} already exists`);
    }
    //* 2. Hash Password
    const passwordHash = await argon2.hash(dto.password);
    const user = this.userRepo.create({
      ...dto,
      passwordHash,
    });
    //* 3. Save the user in the database
    await this.userRepo.save(user);

    //* 4. Generate access token
    const accessToken = await this.tokenService.createAccessToken(
      user.id,
      user.role,
      user.isBanned,
      user.isModerator,
    );

    //* 5. Generate refresh token (hashed in DB)
    const { token: refreshToken, expiresAt } =
      await this.tokenService.createRefreshToken(user.id, ip, userAgent);

    //* 6. Generate email verification token
    const { plain: emailToken } = await this.tokenService.createEmailToken(
      user.id,
      EmailTokenType.VERIFY,
    );

    //* The account and its tokens are already committed above — a mail
    //* provider hiccup here must not fail the signup response the user is
    //* waiting on. The user can still request a fresh verification email.
    try {
      await this.mailService.sendVerificationEmail(
        user.email,
        emailToken,
        user.username,
      );
    } catch (error) {
      this.logger.error('Failed to send verification email', error);
    }
    //* Return the response
    return {
      refreshToken,
      accessToken,
      refreshExpiresAt: expiresAt,
    };
  }

  /**
   * TODO ===================== LOGIN USER ================
   * @param dto
   * @param ip
   * @param userAgent
   * @returns
   */
  async login(dto: LoginDto, ip?: string, userAgent?: string) {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .where('user.email =:emailDto OR user.username =:name', {
        emailDto: dto.email,
        name: dto.username,
      })
      .addSelect('user.passwordHash') //? select unselectable column
      .getOne();
    //* 1.Verify the password and user
    if (!user || !(await argon2.verify(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.isBanned) {
      throw new ForbiddenException(
        user.banReason ?? 'Your account has been banned',
      );
    }
    //* 2. Create access token and refresh token
    const accessToken = await this.tokenService.createAccessToken(
      user.id,
      user.role,
      user.isBanned,
      user.isModerator,
    );
    const { token: refreshToken, expiresAt } =
      await this.tokenService.createRefreshToken(user.id, ip, userAgent);
    return {
      refreshToken,
      accessToken,
      refreshExpiresAt: expiresAt,
    };
  }
  /**
   * TODO ====================== REQUEST PASSWORD RESET TOKEN (EMAIL) =========
   * @param email
   * @param ip
   * @param userAgent
   * @returns
   */
  async generatePasswordResetToken(email: string) {
    //* 1. Get user from the database
    const user = await this.userRepo.findOneBy({
      email,
    });
    //! Return generic response
    if (!user) return { message: `${email} does not exist.` };
    //* 2. Create email token
    try {
      const { plain: resetToken } = await this.tokenService.createEmailToken(
        user.id,
        EmailTokenType.RESET,
      );
      //* 3.Send email (non-blocking)
      await this.mailService.sendPasswordResetEmail(email, resetToken);
    } catch (error) {
      //* Same reasoning as signup: never let a mail-provider failure surface
      //* to the client — the response is intentionally generic either way.
      this.logger.error('Failed to send password reset email', error);
    }
    return;
  }

  async resetPasswordWithToken(token: string, newPassword: string) {
    try {
      //* 1. Get the token
      const tokenRecord = await this.emailRepo.findOne({
        where: {
          type: EmailTokenType.RESET,
          used: false,
          expiresAt: MoreThan(new Date()),
        },
        order: {
          createdAt: 'DESC',
        },
        select: {
          user: {
            id: true,
          },
        },
        relations: ['user'],
      });
      if (!tokenRecord)
        throw new ForbiddenException('Invalid or expired token');

      //* 2.Verify token hash
      const valid = await argon2.verify(tokenRecord.tokenHash, token);
      if (!valid) throw new ForbiddenException('Invalid token');

      //* 3.Update user password
      await this.userRepo.save({
        id: tokenRecord.user.id,
        passwordHash: await argon2.hash(newPassword),
      });
      //* 4 Revoke all valid and active tokens
      await this.tokenService.revokeAllForUser(tokenRecord.user.id);
      //* 5. Mark that email token USED
      await this.emailRepo.update(
        {
          id: tokenRecord.id,
        },
        {
          used: true,
        },
      );
    } catch (error) {
      console.log(error);
      throw error;
    }
    return;
  }
}
