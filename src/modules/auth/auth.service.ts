import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { User } from '@prisma/client';
import { UserRole } from '../../common/types/user-role.enum';
import bcrypt from 'bcryptjs';
import { UserSystemRepository } from '../users/user-system.repository';
import { JwtTokenService } from './jwt-token.service';
import { PrismaService } from '../../database/prisma.service';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import {
  DEFAULT_ACCOUNT_PASSWORD,
  PASSWORD_HASH_ROUNDS,
} from '../users/default-password';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { normalizeInstituteCode } from '../../common/types/institute-code';
import {
  AuthResponse,
  TokenResponse,
  SafeUser,
  UserProfile,
} from './dto/auth-response.dto';
import { permissionsOf } from '../../common/types/permissions';

/**
 * Refresh token TTL in the database: 7 days in milliseconds. It matches the
 * JWT's own default `JWT_REFRESH_EXPIRES_IN=7d`, which is what really ends a
 * session (the old 30 days here never took effect).
 */
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Constant dummy bcrypt hash with cost factor 12.
 * Used for constant-time dummy verification when no login candidates exist,
 * mitigating user enumeration via response timing discrepancies.
 */
const DUMMY_BCRYPT_HASH =
  '$2b$12$2CymbZoQ.zs7zo4Lh1K27.FAAb7AWQ34j2g6W.WTd3m7.CRIJB5DC';

/**
 * Authentication business logic.
 *
 * Owns the login/logout/refresh/profile flows.
 * Uses UserSystemRepository (cross-tenant) because auth operations
 * happen before tenant context is established.
 *
 * Refresh tokens are persisted in the `refresh_tokens` PostgreSQL table
 * with hash + expiry. No Redis dependency.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(UserSystemRepository)
    private readonly userSystemRepository: UserSystemRepository,
    @Inject(JwtTokenService)
    private readonly jwtTokenService: JwtTokenService,
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Authenticate a user with phone + password.
   *
   * Flow:
   *   1. Find users by phone (cross-tenant lookup, or inside the institute
   *      given by instituteCode). Phone is unique per institute only.
   *   2. Verify password with bcrypt; if it matches accounts in several
   *      institutes the client must send instituteCode
   *   3. Generate access + refresh tokens
   *   4. Persist refresh token hash in database
   *   5. Return tokens + sanitized user
   */
  async login(dto: LoginDto): Promise<AuthResponse> {
    // 1. Find candidate users
    const candidates = await this.userSystemRepository.findLoginCandidates(
      dto.phone,
      dto.instituteCode ? normalizeInstituteCode(dto.instituteCode) : undefined,
    );

    // 2. Verify password with timing mitigation
    const matches: User[] = [];
    if (candidates.length === 0) {
      // Execute dummy comparison to equalize response time and prevent user enumeration
      await bcrypt.compare(dto.password, DUMMY_BCRYPT_HASH);
    } else {
      for (const candidate of candidates) {
        if (await bcrypt.compare(dto.password, candidate.passwordHash)) {
          matches.push(candidate);
        }
      }
    }

    Ensure.unauthorized(
      matches.length === 0,
      ErrorMessages.get('invalid_credentials'),
    );
    Ensure.custom(
      matches.length > 1,
      ErrorMessages.get('institute_code_required'),
      400,
    );
    const user = matches[0];
    // Said only after the password matched, so it reveals nothing to a guesser
    Ensure.unauthorized(
      !user.isActive,
      ErrorMessages.get('account_deactivated'),
    );
    await this.assertTeacherActive(user);

    // 3. Generate tokens
    const tokens = this.generateTokenPair(user);

    // 4. Persist refresh token hash in database
    await this.persistRefreshToken(user.id, tokens.refreshToken);

    // 5. Return response (never expose passwordHash)
    return {
      ...tokens,
      user: this.toSafeUser(user),
    };
  }

  /** A deactivated teacher (Teacher.isActive = false) cannot sign in or refresh. */
  private async assertTeacherActive(user: User): Promise<void> {
    if (user.role !== UserRole.TEACHER) return;
    Ensure.unauthorized(
      await this.userSystemRepository.isInactiveTeacher(user.id),
      ErrorMessages.get('account_deactivated'),
    );
  }

  /**
   * Revoke all refresh tokens for a user (logout from all devices).
   */
  async logout(userId: number): Promise<void> {
    await this.prisma.refreshToken.deleteMany({
      where: { userId },
    });
  }

  /**
   * Issue new tokens using a valid refresh token.
   *
   * Flow:
   *   1. Verify refresh token JWT signature + expiry
   *   2. Look up hash in database (revocation check + expiry)
   *   3. Verify user still exists
   *   4. Delete old token and persist new one (rotation)
   */
  async refresh(dto: RefreshTokenDto): Promise<TokenResponse> {
    Ensure.unauthorized(!dto.refreshToken, ErrorMessages.get('token_invalid'));
    const refreshToken = dto.refreshToken!;

    // 1. Verify JWT
    let payload;
    try {
      payload = this.jwtTokenService.verifyRefreshToken(refreshToken);
    } catch {
      throw new UnauthorizedException(ErrorMessages.get('token_invalid'));
    }

    // 2. Verify stored hash in database (checks for revocation + expiry)
    const currentHash = this.jwtTokenService.hashToken(refreshToken);
    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: currentHash },
    });

    Ensure.unauthorized(
      !storedToken || storedToken.expiresAt < new Date(),
      ErrorMessages.get('token_invalid'),
    );

    // 3. Verify user still exists and is not deactivated (soft-deleted)
    const user = await this.userSystemRepository.findByIdWithInstitute(
      payload.sub,
    );
    Ensure.unauthorized(!user, ErrorMessages.get('token_invalid'));
    const validUser = user!;
    Ensure.unauthorized(
      !validUser.isActive,
      ErrorMessages.get('account_deactivated'),
    );
    await this.assertTeacherActive(validUser);

    // 4. Delete old token and rotate
    await this.prisma.refreshToken.delete({
      where: { id: storedToken!.id },
    });

    const tokens = this.generateTokenPair(validUser);
    await this.persistRefreshToken(validUser.id, tokens.refreshToken);

    return tokens;
  }

  /**
   * The user picks a new password (the forced first step on a default
   * password). All sessions are revoked and a fresh pair is issued so the
   * caller stays signed in.
   */
  async changePassword(
    userId: number,
    dto: ChangePasswordDto,
  ): Promise<AuthResponse> {
    const user = await this.userSystemRepository.findByIdWithInstitute(userId);
    if (!user) throw new UnauthorizedException(ErrorMessages.get('token_invalid'));
    Ensure.unauthorized(
      !(await bcrypt.compare(dto.currentPassword, user.passwordHash)),
      ErrorMessages.get('current_password_wrong'),
    );
    Ensure.custom(
      dto.newPassword === DEFAULT_ACCOUNT_PASSWORD,
      ErrorMessages.get('password_same_as_default'),
      400,
    );

    const updated = await this.userSystemRepository.setPassword(
      userId,
      await bcrypt.hash(dto.newPassword, PASSWORD_HASH_ROUNDS),
    );
    await this.logout(userId);
    const tokens = this.generateTokenPair(updated);
    await this.persistRefreshToken(userId, tokens.refreshToken);
    return { ...tokens, user: this.toSafeUser(updated) };
  }

  /**
   * Get the authenticated user's full profile with institute details.
   */
  async getProfile(userId: number): Promise<UserProfile> {
    const user = await this.userSystemRepository.findByIdWithInstitute(userId);
    Ensure.exists(user, 'User');

    const { passwordHash: _passwordHash, ...safeUser } = user;
    // The dashboard reads permissions from here; it never duplicates the map
    return {
      ...safeUser,
      permissions: permissionsOf(user.role),
    } as UserProfile;
  }

  // ── Private helpers ────────────────────────────────────────────────────

  private generateTokenPair(user: User): TokenResponse {
    const accessToken = this.jwtTokenService.generateAccessToken({
      sub: user.id,
      instituteId: user.instituteId,
      role: user.role,
      ...(user.mustChangePassword && { mcp: true }),
    });

    const refreshToken = this.jwtTokenService.generateRefreshToken({
      sub: user.id,
    });

    return { accessToken, refreshToken };
  }

  private async persistRefreshToken(
    userId: number,
    refreshToken: string,
  ): Promise<void> {
    const hash = this.jwtTokenService.hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hash,
        expiresAt,
      },
    });
  }

  private toSafeUser(user: User): SafeUser {
    return {
      id: user.id,
      instituteId: user.instituteId,
      fullName: user.fullName,
      phone: user.phone,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
