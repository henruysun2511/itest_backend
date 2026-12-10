import { ForbiddenException } from '@nestjs/common';
import { ExamSessionController } from 'modules/exam-session/controllers/exam-session.controller';

// Exercise the real controller with fake collaborators; no app or database mutation.
describe('Exam session control authorization (BR-SES-003-06 / BR-SES-004-01)', () => {
  const sessionId = 'session-fixture';
  const account = (roleName: string) => ({ roleName, accountId: 'account-fixture' }) as any;
  const setup = (assigned = false) => {
    const service = {
      changeStatus: jest.fn().mockResolvedValue({ status: 'IN_PROGRESS' }),
      setPauseState: jest.fn().mockResolvedValue({ status: 'PAUSE' }),
      closeExamSession: jest.fn().mockResolvedValue(undefined),
      setExamSessionLockState: jest.fn().mockResolvedValue({ isLocked: true })
    };
    const assignments = { isTeacherAssignedToSession: jest.fn().mockResolvedValue(assigned) };
    return {
      service,
      assignments,
      controller: new ExamSessionController(service as any, {} as any, assignments as any)
    };
  };
  const actions = (controller: ExamSessionController, actor: any) => [
    () => controller.changeStatus(sessionId, { status: 'IN_PROGRESS' } as any, actor),
    () => controller.setPauseState(sessionId, { isPaused: true }, actor),
    () => controller.setPauseState(sessionId, { isPaused: false }, actor),
    () => controller.closeExamSession(sessionId, actor),
    () => controller.setExamSessionLockState(sessionId, { isLocked: true }, actor),
    () => controller.setExamSessionLockState(sessionId, { isLocked: false }, actor)
  ];
  it('denies students and unassigned teachers before invoking any mutation', async () => {
    const { service, assignments, controller } = setup();
    for (const actor of [account('STUDENT'), account('TEACHER'), account('UNKNOWN'), undefined]) {
      for (const run of actions(controller, actor)) await expect(run()).rejects.toBeInstanceOf(ForbiddenException);
    }
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
    expect(assignments.isTeacherAssignedToSession).toHaveBeenCalledTimes(6);
    expect(assignments.isTeacherAssignedToSession).toHaveBeenCalledWith('account-fixture', sessionId);
  });
  it('allows admin and assigned teacher without bypassing underlying service validation', async () => {
    const { service, assignments, controller } = setup(true);
    for (const actor of [account('ADMIN'), account('TEACHER')]) {
      for (const run of actions(controller, actor)) await run();
    }
    expect(assignments.isTeacherAssignedToSession).toHaveBeenCalledTimes(6);
    expect(service.changeStatus).toHaveBeenCalledTimes(2);
    expect(service.setPauseState).toHaveBeenCalledWith(sessionId, true);
    expect(service.setPauseState).toHaveBeenCalledWith(sessionId, false);
    expect(service.closeExamSession).toHaveBeenCalledTimes(2);
    expect(service.setExamSessionLockState).toHaveBeenCalledWith(sessionId, true);
    expect(service.setExamSessionLockState).toHaveBeenCalledWith(sessionId, false);
    service.changeStatus.mockRejectedValueOnce(new Error('invalid transition'));
    await expect(controller.changeStatus(sessionId, { status: 'FINISHED' } as any, account('ADMIN'))).rejects.toThrow(
      'invalid transition'
    );
  });
});
