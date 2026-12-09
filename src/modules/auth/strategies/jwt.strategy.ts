import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IAccountRequest } from 'shared/interfaces';
import { AccountService } from 'modules/account/services/account.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private readonly accountService: AccountService
  ) {
    const secret = configService.get<string>('JWT_ACCESS_TOKEN_SECRET');
    if (!secret) throw new Error('JWT_ACCESS_TOKEN_SECRET not configured');

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async validate(payload: any): Promise<IAccountRequest> {
    const account = await this.accountService.findById(payload.sub);
    if (!account || account.status !== 'ACTIVE' || account.deletedAt) {
      throw new UnauthorizedException('Account is inactive');
    }
    return {
      accountId: payload.sub,
      roleName: payload.roleName,
      numberCode: payload.numberCode,
      ...(payload.needSetPassword && { needSetPassword: true })
    };
  }
}
