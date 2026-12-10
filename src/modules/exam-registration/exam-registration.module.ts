import { forwardRef, Module } from '@nestjs/common';
import { ExamSessionModule } from 'modules/exam-session/exam-session.module';
import { StudentModule } from 'modules/student/student.module';
import { ExamSessionTeacherModule } from 'modules/exam-session-teacher/exam-session-teacher.module';

import { ExamRegistrationController } from './controllers/exam-registration.controller';
import { ExamRegistrationService } from './services/exam-registration.service';
import { ExamRegistrationRepository } from './repositories/exam-registration.repository';

@Module({
  imports: [forwardRef(() => ExamSessionModule), forwardRef(() => StudentModule), ExamSessionTeacherModule],
  controllers: [ExamRegistrationController],
  providers: [ExamRegistrationService, ExamRegistrationRepository],
  exports: [ExamRegistrationService]
})
export class ExamRegistrationModule {}
