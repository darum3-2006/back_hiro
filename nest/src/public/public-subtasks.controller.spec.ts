import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../auth/jwt.strategy';
import { FlagsService } from '../masters/flags.service';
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
  let subtasks: jest.Mocked<Pick<SubtasksService, 'listByTask' | 'create' | 'update' | 'remove'>>;
  let flags: jest.Mocked<Pick<FlagsService, 'listByProject'>>;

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
    subtasks = {
      listByTask: jest.fn().mockResolvedValue([subtask]),
      create: jest.fn().mockResolvedValue(subtask),
      update: jest.fn().mockResolvedValue(subtask),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    flags = {
      listByProject: jest.fn().mockResolvedValue([{ code: 'urgent' }, { code: 'blocked' }]),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicSubtasksController],
      providers: [
        { provide: ProjectsService, useValue: projects },
        { provide: TasksService, useValue: tasks },
        { provide: SubtasksService, useValue: subtasks },
        { provide: FlagsService, useValue: flags },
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

  const publicSubtask = {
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
  };

  describe('create', () => {
    it('seq で解決したタスクに、API キーの持ち主の操作として作り、公開表現で返す', async () => {
      const dto = { title: '設計レビュー', assigneeMemberId: 'm1', flagCodes: ['urgent'] };

      const result = await controller.create(user, 'demo', 15, dto);

      expect(subtasks.create).toHaveBeenCalledWith('t1', 'p1', 'task-1', dto, 'u1');
      expect(result).toEqual(publicSubtask);
    });

    it('プロジェクトに無いフラグコードは 400 で、作らない', async () => {
      await expect(
        controller.create(user, 'demo', 15, { title: 'x', flagCodes: ['urgent', 'nope'] }),
      ).rejects.toThrow(new BadRequestException('存在しないフラグコードです: nope'));
      expect(flags.listByProject).toHaveBeenCalledWith('t1', 'p1');
      expect(subtasks.create).not.toHaveBeenCalled();
    });

    it('フラグを送らなければフラグ一覧を引かない', async () => {
      await controller.create(user, 'demo', 15, { title: 'x' });

      expect(flags.listByProject).not.toHaveBeenCalled();
    });

    it('アーカイブ済みプロジェクトには作れない（400）', async () => {
      projects.findByKeyInTenant.mockResolvedValue({
        ...project,
        archivedAt: new Date(),
      } as Project);

      await expect(controller.create(user, 'demo', 15, { title: 'x' })).rejects.toThrow(
        BadRequestException,
      );
      expect(subtasks.create).not.toHaveBeenCalled();
    });

    it('存在しないタスクは 404', async () => {
      tasks.findBySeqInProject.mockRejectedValue(new NotFoundException());

      await expect(controller.create(user, 'demo', 999, { title: 'x' })).rejects.toThrow(
        NotFoundException,
      );
      expect(subtasks.create).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('親タスクと id を内部の更新処理へ渡し、公開表現で返す', async () => {
      const dto = { done: true, deadline: null };

      const result = await controller.update(user, 'demo', 15, 's1', dto);

      expect(subtasks.update).toHaveBeenCalledWith('t1', 'p1', 'task-1', 's1', dto, 'u1');
      expect(result).toEqual(publicSubtask);
    });

    it('プロジェクトに無いフラグコードは 400 で、更新しない', async () => {
      await expect(
        controller.update(user, 'demo', 15, 's1', { flagCodes: ['nope'] }),
      ).rejects.toThrow(BadRequestException);
      expect(subtasks.update).not.toHaveBeenCalled();
    });

    it('空配列はフラグを全部外す指定なので通す', async () => {
      await controller.update(user, 'demo', 15, 's1', { flagCodes: [] });

      expect(flags.listByProject).not.toHaveBeenCalled();
      expect(subtasks.update).toHaveBeenCalledWith(
        't1',
        'p1',
        'task-1',
        's1',
        { flagCodes: [] },
        'u1',
      );
    });

    it('アーカイブ済みプロジェクトでも更新できる（タスクの更新と同じ）', async () => {
      projects.findByKeyInTenant.mockResolvedValue({
        ...project,
        archivedAt: new Date(),
      } as Project);

      await expect(controller.update(user, 'demo', 15, 's1', { done: true })).resolves.toEqual(
        publicSubtask,
      );
    });

    it('別のタスクのサブタスクなど、見つからなければ 404', async () => {
      subtasks.update.mockRejectedValue(new NotFoundException());

      await expect(controller.update(user, 'demo', 15, 'other', { done: true })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('remove', () => {
    it('親タスクと id を内部の削除処理へ渡す', async () => {
      await expect(controller.remove(user, 'demo', 15, 's1')).resolves.toBeUndefined();

      expect(subtasks.remove).toHaveBeenCalledWith('t1', 'p1', 'task-1', 's1', 'u1');
    });

    it('存在しないタスクは 404', async () => {
      tasks.findBySeqInProject.mockRejectedValue(new NotFoundException());

      await expect(controller.remove(user, 'demo', 999, 's1')).rejects.toThrow(NotFoundException);
      expect(subtasks.remove).not.toHaveBeenCalled();
    });
  });
});
