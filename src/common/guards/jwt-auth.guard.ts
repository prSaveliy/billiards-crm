import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { authConfig } from '../../config';
import { UsersRepository } from '../../users/users.repository';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { RequestWithUser } from '../types/request-with-user.type';

interface AccessTokenPayload {
  sub: string;
  email: string;
  role: string;
  ver: number;
  type: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly accessSecret: string;
  private readonly jwtIssuer: string;
  private readonly jwtAudience: string;

  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    @Inject(authConfig.KEY)
    auth: ConfigType<typeof authConfig>,
    private readonly usersRepository: UsersRepository,
  ) {
    this.accessSecret = auth.accessSecret;
    this.jwtIssuer = auth.issuer;
    this.jwtAudience = auth.audience;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid authorization token');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new UnauthorizedException('Missing or invalid authorization token');
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.accessSecret,
        algorithms: ['HS256'],
        issuer: this.jwtIssuer,
        audience: this.jwtAudience,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (payload.type !== 'access' || !payload.sub) {
      throw new UnauthorizedException('Invalid token type');
    }

    const user = await this.usersRepository.findActiveAuthUser(payload.sub);

    if (!user) {
      throw new UnauthorizedException('Account is inactive or does not exist');
    }

    if (payload.ver !== user.token_version) {
      throw new UnauthorizedException('Access token has been revoked');
    }

    request.user = {
      userId: user.user_id,
      email: user.email,
      role: user.role,
      playerId: user.player?.player_id ?? null,
    };

    return true;
  }
}
