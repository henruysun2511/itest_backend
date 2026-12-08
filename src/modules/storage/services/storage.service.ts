import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from 'common/constants';
import { env } from 'config';
import { SupabaseService } from 'modules/supabase/supabase.service';
import { v4 as uuidv4 } from 'uuid';

import { SignedUrlDto } from '../dtos';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly supabase;

  constructor(private supabaseService: SupabaseService) {
    this.supabase = this.supabaseService.getClient();
  }

  getSupabase() {
    return this.supabase;
  }

  async uploadFile(file: Express.Multer.File, bucket: string, options?: { folder?: string }) {
    if (!file) throw new BadRequestException('Vui lòng upload file!');
    const objectKey = `${options?.folder}/${uuidv4()}.${file.mimetype.split('/')[1]}`;

    const { error } = await this.supabase.storage.from(bucket).upload(objectKey, file.buffer, {
      contentType: file.mimetype,
      upsert: false
    });

    if (error) throw error;
    const signedUrl = await this.getSignedUrl({
      filePath: objectKey,
      expiresIn: parseInt(env.SUPABASE_SIGNED_URL_EXPIRES_IN),
      bucket
    });
    return {
      objectKey,
      signedUrl
    };
  }

  async moveFile(fromPath: string, toPath: string, bucket: string): Promise<void> {
    const { error } = await this.supabase.storage.from(bucket).move(fromPath, toPath);

    if (error) {
      throw new BadRequestException(`Failed to move file: ${error.message}`);
    }

    this.logger.log(`File moved from ${fromPath} to ${toPath}`);
  }

  async getSignedUrl(signedUrlDto: SignedUrlDto): Promise<string> {
    const { bucket, expiresIn, filePath } = signedUrlDto;
    if (!AppConfig.ALLOWED_BUCKETS.includes(bucket as (typeof AppConfig.ALLOWED_BUCKETS)[number])) {
      throw new BadRequestException('Storage bucket is not allowed');
    }
    const requestedExpiry = Number(expiresIn ?? env.SUPABASE_SIGNED_URL_EXPIRES_IN);
    if (!Number.isFinite(requestedExpiry) || requestedExpiry <= 0) {
      throw new BadRequestException('Signed URL expiry must be a positive number');
    }
    const safeExpiry = Math.min(Math.floor(requestedExpiry), 86400);

    const { data, error } = await this.supabase.storage
      .from(bucket)
      .createSignedUrl(filePath, safeExpiry);

    if (error) {
      throw new BadRequestException(`Failed to create signed URL: ${error.message}`);
    }

    return data.signedUrl;
  }

  async deleteFile(filePath: string, bucketName: string, options?: { throwError?: boolean }) {
    const { data, error } = await this.supabase.storage.from(bucketName).remove([filePath]);

    // ✅ Nếu throwError = true (hoặc mặc định), throw exception
    if (error && (options?.throwError ?? true)) {
      throw new BadRequestException(`Lỗi khi xóa file: ${error.message}`);
    }

    // ✅ Nếu throwError = false, chỉ log và return kết quả
    if (error) {
      this.logger.warn(`Failed to delete file ${filePath}: ${error.message}`);
      return {
        success: false,
        message: error.message,
        data: null
      };
    }

    return {
      success: true,
      message: 'Xóa file thành công',
      data
    };
  }

  async uploadAudio(file: Express.Multer.File, bucket: string, options?: { folder?: string }) {
    return this.uploadFile(file, bucket, options);
  }

  async uploadVideo(file: Express.Multer.File, bucket: string, options?: { folder?: string }) {
    return this.uploadFile(file, bucket, options);
  }
}
