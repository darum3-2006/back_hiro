import { Controller, Get, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/jwt.strategy';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ProjectsService } from '../projects/projects.service';
import { SubtasksService } from '../subtasks/subtasks.service';
import { TasksService } from '../tasks/tasks.service';
import { PublicSubtask, toPublicSubtask } from './dto/public-subtask';

/**
 * 公開API: タスクのサブタスク（参照のみ）。
 * 閲覧権があれば取得できる。並びは親タスク内の並び順（画面と同じ）。
 */
@Controller('v1/projects/:key/tasks/:seq/subtasks')
@UseGuards(ApiKeyGuard, ProjectAccessGuard)
export class PublicSubtasksController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly subtasks: SubtasksService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('key') key: string,
    @Param('seq', ParseIntPipe) seq: number,
  ): Promise<PublicSubtask[]> {
    const project = await this.projects.findByKeyInTenant(user.tenantId, key);
    const task = await this.tasks.findBySeqInProject(user.tenantId, project.id, seq);
    const subtasks = await this.subtasks.listByTask(user.tenantId, project.id, task.id);
    return subtasks.map(toPublicSubtask);
  }
}
