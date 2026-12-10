import { BadRequestException, Body, Controller, Delete, Post, UploadedFile } from '@nestjs/common';
import { MediaUploadInterceptor } from 'common/interceptors';
import { Roles, User } from 'common/decorators';
import { UserRole } from 'common/enums';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CLOUDINARY_FOLDERS } from 'common/constants';
import { env } from 'config';
import { PrismaService } from 'modules/prisma/prisma.service';
import { IAccountRequest } from 'shared/interfaces';

import { CloudinaryService } from './cloudinary.service';
import { DeleteMediaDto } from './dtos';

@ApiBearerAuth()
@Controller('cloudinaries')
export class CloudinaryController {
  constructor(
    private readonly cloudinaryService: CloudinaryService,
    private readonly prisma: PrismaService
  ) {}

  @Post('media')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @MediaUploadInterceptor()
  async uploadImages(
    @UploadedFile() file: Express.Multer.File,
    @Body('folder') folder: string,
    @User() account: IAccountRequest
  ) {
    return this.cloudinaryService.uploadMedia(file, folder, account.accountId);
  }

  @Post('avatars')
  @MediaUploadInterceptor()
  async uploadAvatar(@UploadedFile() file: Express.Multer.File, @User() account: IAccountRequest) {
    return this.cloudinaryService.uploadMedia(file, CLOUDINARY_FOLDERS.AVATAR, account.accountId);
  }

  // Compare stored delivery URLs to the provider public ID, ignoring delivery version
  // and format. Check both part and question-group references before destroying media.
  private referencesMedia(value: string, dto: DeleteMediaDto): boolean {
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol) || url.hostname !== 'res.cloudinary.com') return false;
      const segments = url.pathname.split('/').slice(1).map(decodeURIComponent);
      if (segments[0] !== env.CLOUDINARY_CLOUD_NAME || segments[1] !== dto.resourceType || segments[2] !== 'upload')
        return false;
      const path = segments.slice(3);
      const matches = (key: string) =>
        key === dto.publicId || (dto.resourceType !== 'raw' && key.replace(/\.[^./]+$/, '') === dto.publicId);
      if (matches(path.join('/'))) return true;
      return path.some((segment, index) => /^v\d+$/.test(segment) && matches(path.slice(index + 1).join('/')));
    } catch {
      return false;
    }
  }

  @Delete('media')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  async deleteMedia(@Body() dto: DeleteMediaDto, @User() account: IAccountRequest) {
    const [parts, groups] = await Promise.all([
      this.prisma.part.findMany({ where: { mediaUrls: { isEmpty: false } }, select: { mediaUrls: true } }),
      this.prisma.questionGroup.findMany({ where: { mediaUrls: { isEmpty: false } }, select: { mediaUrls: true } })
    ]);
    if ([...parts, ...groups].some((row) => row.mediaUrls.some((url) => this.referencesMedia(url, dto)))) {
      throw new BadRequestException('Không thể xóa tài nguyên đang được đề thi sử dụng');
    }
    return this.cloudinaryService.deleteMedia(dto, account.accountId, account.roleName === UserRole.ADMIN);
  }
}
