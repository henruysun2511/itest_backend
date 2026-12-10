import { Body, Controller, Get, Param, Put, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { SwaggerDoc } from 'common/swagger';
import { TrimInterceptor } from 'common/interceptors';
import { ResponseMessage, Roles } from 'common/decorators';
import { UserRole } from 'common/enums';

import { TeacherService } from '../services/teacher.service';
import { UpdateTeacherDto } from '../dtos';

@ApiBearerAuth()
@Controller('teachers')
export class TeacherController {
  constructor(private readonly teacherService: TeacherService) {}

  @SwaggerDoc({
    summary: 'Get All Teachers',
    status: 200
  })
  @Get()
  @Roles(UserRole.ADMIN)
  @ResponseMessage('Lấy danh sách giáo viên thành công')
  async getAll() {
    return this.teacherService.findAll();
  }

  @SwaggerDoc({
    summary: 'Update Teacher',
    bodyType: UpdateTeacherDto,
    status: 200
  })
  @Put(':teacherId')
  @Roles(UserRole.ADMIN)
  @UseInterceptors(new TrimInterceptor())
  @ResponseMessage('Cập nhật giáo viên thành công')
  async update(@Param('teacherId') teacherId: string, @Body() dto: UpdateTeacherDto) {
    return this.teacherService.update(teacherId, dto);
  }
}
