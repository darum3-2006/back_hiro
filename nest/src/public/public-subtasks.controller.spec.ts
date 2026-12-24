import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../auth/jwt.strategy';
import { ProjectAccessService } from '../projects/project-access.service';
import type { Project } from '../projects/project.entity';
import { ProjectsService } from '../projects/projects.service';
import type { SubtaskResponse } from '../subtasks/subtasks.service';
import { SubtasksService } from '../subtasks/subtasks.service';
import type { TaskResponse } from '../tasks/tasks.service';
import { TasksService } from '../tasks/tasks.service';
import { UsersService } from '../users/users.service';
import { PublicSubtasksController } from './public-subtasks.controller';

describe('PublicSubtasksController', () => {
  let controller: PublicSubtasksController;
  let projects: jest.Mocked<Pick<ProjectsService, 'findByKeyInTenant'>>;
  let tasks: jest.Mocked<Pick<TasksService, 'findBySeqInProject'>>;
  let subtasks: jest.Mocked<Pick<SubtasksService, 'listByTask'>>;

  const user: AuthenticatedUser = { userId: 'u1', tenantId: 't1', role: 'power_user' };
  const project = { id: 'p1', key: 'DEMO', archivedAt: null } as Project;
  const task = { id: 'task-1', seq: 15 } as TaskResponse;
  const createdAt = new Date('2026-12-01T00:00:00Z');
  const completedAt = new Date('2026-12-02T00:00:00Z');
  const subtask = {
    id: 's1',
    projectId: 'p1',
    taskId: 'task-1',
    title: '設計レビュー',
    assigneeMemberId: 'm1',
    deadline: '2026-12-20',
    memo: 'メモ',
    done: true,
    completedAt,
    position: 0,
    flagCodes: ['urgent'],
    createdAt,
    updatedAt: createdAt,
  } as SubtaskResponse;

  beforeEach(async () => {
    projects = { findByKeyInTenant: jest.fn().mockResolvedValue(project) };
    tasks = { findBySeqInProject: jest.fn().mockResolvedValue(task) };
    subtasks = { listByTask: jest.fn().mockResolvedValue([subtask]) };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicSubtasksController],
      providers: [
        { provide: ProjectsService, useValue: projects },
        { provide: TasksService, useValue: tasks },
        { provide: SubtasksService, useValue: subtasks },
        // ApiKeyGuard / ProjectAccessGuard の依存（ガード自体はユニットテストでは発動しない）
        { provide: UsersService, useValue: {} },
        { provide: ProjectAccessService, useValue: {} },
      ],
    }).compile();

    controller = module.get(PublicSubtasksController);
  });

  describe('list', () => {
    it('seq で解決したタスクのサブタスクを公開表現で返す（内部の projectId / taskId は出さない）', async () => {
      const result = await controller.list(user, 'demo', 15);

      expect(projects.findByKeyInTenant).toHaveBeenCalledWith('t1', 'demo');
      expect(tasks.findBySeqInProject).toHaveBeenCalledWith('t1', 'p1', 15);
      expect(subtasks.listByTask).toHaveBeenCalledWith('t1', 'p1', 'task-1');
      expect(result).toEqual([
        {
          id: 's1',
          title: '設計レビュー',
          done: true,
          assigneeMemberId: 'm1',
          deadline: '2026-12-20',
          flagCodes: ['urgent'],
          memo: 'メモ',
          position: 0,
          completedAt,
          createdAt,
          updatedAt: createdAt,
        },
      ]);
    });

    it('サブタスクが無ければ空配列', async () => {
      subtasks.listByTask.mockResolvedValue([]);

      await expect(controller.list(user, 'demo', 15)).resolves.toEqual([]);
    });

    it('存在しないタスクは 404', async () => {
      tasks.findBySeqInProject.mockRejectedValue(new NotFoundException());

      await expect(controller.list(user, 'demo', 999)).rejects.toThrow(NotFoundException);
      expect(subtasks.listByTask).not.toHaveBeenCalled();
    });
  });
});
