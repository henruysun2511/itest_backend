import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { CloudinaryConfig } from 'config';
import { PrismaModule } from 'modules/prisma/prisma.module';

import { CloudinaryService } from './cloudinary.service';
import { CloudinaryController } from './cloudinary.controller';

@Module({
  imports: [ConfigModule, PrismaModule],
  controllers: [CloudinaryController],
  providers: [
    CloudinaryService,
    {
      provide: 'CLOUDINARY',
      useFactory: (configService: ConfigService) => CloudinaryConfig(configService),
      inject: [ConfigService] // 👈 thêm dòng này để Nest biết cần inject ConfigService
    }
  ],
  exports: [CloudinaryService]
})
export class CloudinaryModule {}
