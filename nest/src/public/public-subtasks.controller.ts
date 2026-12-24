import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/jwt.strategy';
import { FlagsService } from '../masters/flags.service';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ProjectsService } from '../projects/projects.service';
import { SubtasksService } from '../subtasks/subtasks.service';
import { TasksService } from '../tasks/tasks.service';
import type { Project } from '../projects/project.entity';
import { PublicSubtask, toPublicSubtask } from './dto/public-subtask';
import { PublicCreateSubtaskDto, PublicUpdateSubtaskDto } from './dto/public-subtask-input';

/**
 * 公開API: タスクのサブタスク。
 * - 一覧: 閲覧権があれば取得できる。並びは親タスク内の並び順（画面と同じ）
 * - 作成・更新・削除: ProjectAccessGuard がプロジェクトメンバーだけに絞る（画面と同じ権限）。
 *   内部の処理を経由するため、変更履歴・Slack / アプリ内通知・
 *   「完了した親には未完了の子を足せない」などの決まりも画面と同じに効く
 */
@Controller('v1/projects/:key/tasks/:seq/subtasks')
@UseGuards(ApiKeyGuard, ProjectAccessGuard)
export class PublicSubtasksController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly subtasks: SubtasksService,
    private readonly flags: FlagsService,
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

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('key') key: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Body() dto: PublicCreateSubtaskDto,
  ): Promise<PublicSubtask> {
    const { project, task } = await this.resolveTask(user, key, seq);
    this.assertNotArchived(project);
    await this.assertFlagCodesExist(user.tenantId, project.id, dto.flagCodes);
    const created = await this.subtasks.create(
      user.tenantId,
      project.id,
      task.id,
      dto,
      user.userId,
    );
    return toPublicSubtask(created);
  }

  /** 部分更新。送った項目だけ変わる（flagCodes は全置換） */
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('key') key: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PublicUpdateSubtaskDto,
  ): Promise<PublicSubtask> {
    const { project, task } = await this.resolveTask(user, key, seq);
    await this.assertFlagCodesExist(user.tenantId, project.id, dto.flagCodes);
    const updated = await this.subtasks.update(
      user.tenantId,
      project.id,
      task.id,
      id,
      dto,
      user.userId,
    );
    return toPublicSubtask(updated);
  }

  /** 削除。元に戻せない（画面からの削除と同じく、親タスクの変更履歴にだけ残る） */
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('key') key: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    const { project, task } = await this.resolveTask(user, key, seq);
    await this.subtasks.remove(user.tenantId, project.id, task.id, id, user.userId);
  }

  private resolveTask = async (user: AuthenticatedUser, key: string, seq: number) => {
    const project = await this.projects.findByKeyInTenant(user.tenantId, key);
    const task = await this.tasks.findBySeqInProject(user.tenantId, project.id, seq);
    return { project, task };
  };

  /**
   * プロジェクトに無いフラグコードは 400。内部の処理は黙って無視するが、公開APIでは
   * 送り間違いに気づけるよう入口で弾く（画面の動きは変えない）
   */
  private assertFlagCodesExist = async (
    tenantId: string,
    projectId: string,
    flagCodes: string[] | undefined,
  ): Promise<void> => {
    if (!flagCodes || flagCodes.length === 0) return;
    const known = new Set((await this.flags.listByProject(tenantId, projectId)).map((f) => f.code));
    const unknown = flagCodes.filter((c) => !known.has(c));
    if (unknown.length > 0) {
      throw new BadRequestException(`存在しないフラグコードです: ${unknown.join(', ')}`);
    }
  };

  /**
   * アーカイブ済みプロジェクトには作れない。公開APIのタスクと同じく、作成だけ止めて
   * 更新・削除は通す（アーカイブ後の後片付けができるように）
   */
  private assertNotArchived = (project: Project): void => {
    if (project.archivedAt !== null) {
      throw new BadRequestException('アーカイブ済みプロジェクトにはサブタスクを作成できません');
    }
  };
}
