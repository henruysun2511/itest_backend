import { createHash } from 'node:crypto';

import { ExecutionContext, HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RedisService } from 'modules/redis/redis.service';
import { env } from 'config';

@Injectable()
export class LocalAuthGuard extends AuthGuard('local') {
  private readonly logger = new Logger(LocalAuthGuard.name);
  constructor(private readonly redis: RedisService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // Express IP uses the configured trusted-proxy policy, not arbitrary client headers.
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key =
      env.APP_NAME + ':' + env.PROJECT_STAGE + ':auth:login:' + createHash('sha256').update(String(ip)).digest('hex');
    let blocked: boolean;
    try {
      blocked = await this.redis.isLoginBlocked(key);
    } catch {
      throw new ServiceUnavailableException('Không thể xác thực đăng nhập lúc này');
    }
    if (blocked) throw new HttpException('Quá nhiều lần đăng nhập không thành công', 429);
    try {
      return (await super.canActivate(context)) === true;
    } catch (error) {
      if (error instanceof HttpException && [400, 401, 403, 404].includes(error.getStatus())) {
        let count: number;
        try {
          count = await this.redis.recordLoginFailure(key);
        } catch {
          throw new ServiceUnavailableException('Không thể xác thực đăng nhập lúc này');
        }
        if (count >= 10) this.logger.warn('Failed-login rate limit reached');
        if (count > 10) throw new HttpException('Quá nhiều lần đăng nhập không thành công', 429);
      }
      throw error;
    }
  }
}
