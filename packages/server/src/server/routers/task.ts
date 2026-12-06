/**
 * @fileoverview HTTP routes for the scheduled tasks of one agent.
 *
 * Routes:
 * - GET    /api/agents/:agentId/tasks             - List tasks
 * - POST   /api/agents/:agentId/tasks             - Create task
 * - PUT    /api/agents/:agentId/tasks/:id         - Update task
 * - PUT    /api/agents/:agentId/tasks/:id/enabled - Turn a task on or off
 * - POST   /api/agents/:agentId/tasks/:id/run     - Run a task now
 * - DELETE /api/agents/:agentId/tasks/:id         - Delete task
 *
 * 校验只在服务端做，每一次拒绝都带错误码，表单拿码查自己的语言文件。
 */

import { Router } from 'express';
import type { Request } from 'express';
import {
  TASK_ERROR_CODES,
  TaskDraftSchema,
  type TaskDraft,
  type TaskItem,
} from '@persona/shared';
import { getAgentConfig } from '../../agent/index.js';
import { scheduleProblem } from '../../task/task-schedule.js';
import {
  createTask,
  deleteTask,
  getTask,
  listTasks,
  setTaskEnabled,
  updateTask,
} from '../../task/task-store.js';
import { runTaskNow } from '../../task/task-scheduler.js';
import { AppError } from '../../util/errors.js';
import { asyncHandler, getParam, requireParam } from './utils.js';
import type { SessionManagersMap } from './agent.js';

export function createTaskRouter(sessionManagers: SessionManagersMap): Router {
  const router = Router({ mergeParams: true });

  /** 路径上的 Agent 编号，Agent 不存在时 404 */
  function agentOf(req: Request): string {
    const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
    if (!getAgentConfig(agentId)) throw new AppError(404, 'Agent not found');
    return agentId;
  }

  /** 路径上的任务编号，不是正整数就 400 */
  function taskIdOf(req: Request): number {
    const id = Number.parseInt(
      requireParam(getParam(req.params['id']), 'Task ID'),
      10
    );
    if (!Number.isInteger(id) || id <= 0) {
      throw new AppError(400, 'Invalid task id');
    }
    return id;
  }

  /** 当前 Agent 名下的任务，Agent 不存在或者任务不存在、不属于这个 Agent 都按不存在回 */
  function ownTask(req: Request): TaskItem {
    const agentId = agentOf(req);
    const task = getTask(taskIdOf(req));
    if (!task || task.agentId !== agentId) {
      throw new AppError(404, 'Task not found', TASK_ERROR_CODES.notFound);
    }
    return task;
  }

  /**
   * 校验并收窄请求体。
   * 先过 shared 的 zod 形状，再过时间上的合法性，最后看绑定的会话在不在。
   * 任一层不过抛 AppError 400，消息用校验函数给的英文句子，code 用它给的错误码。
   */
  function parseTaskDraft(req: Request, agentId: string): TaskDraft {
    const parsed = TaskDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        `Invalid task: ${parsed.error.issues[0]?.path.join('.') ?? 'body'}`,
        TASK_ERROR_CODES.invalidDraft
      );
    }
    const problem = scheduleProblem(parsed.data.schedule, new Date());
    if (problem) throw new AppError(400, problem.message, problem.code);
    if (parsed.data.target.kind === 'session') {
      const manager = sessionManagers.get(agentId);
      if (!manager?.getSession(parsed.data.target.sessionId)) {
        throw new AppError(
          400,
          'Target session not found',
          TASK_ERROR_CODES.targetSessionNotFound
        );
      }
    }
    return parsed.data;
  }

  router.get(
    '/',
    asyncHandler('TASK', 'Error listing tasks', (req, res) => {
      res.json({ tasks: listTasks(agentOf(req)) });
    })
  );

  router.post(
    '/',
    asyncHandler('TASK', 'Error creating task', (req, res) => {
      const agentId = agentOf(req);
      const result = createTask(
        agentId,
        parseTaskDraft(req, agentId),
        new Date()
      );
      if (!result.ok) {
        throw new AppError(
          409,
          'Task limit reached',
          TASK_ERROR_CODES.limitReached
        );
      }
      res.status(201).json({ task: result.task });
    })
  );

  router.put(
    '/:id',
    asyncHandler('TASK', 'Error updating task', (req, res) => {
      const task = ownTask(req);
      res.json({
        task: updateTask(
          task.id,
          parseTaskDraft(req, task.agentId),
          new Date()
        ),
      });
    })
  );

  router.put(
    '/:id/enabled',
    asyncHandler('TASK', 'Error toggling task', (req, res) => {
      const task = ownTask(req);
      const enabled = req.body?.['enabled'];
      if (typeof enabled !== 'boolean') {
        throw new AppError(
          400,
          'enabled must be a boolean',
          TASK_ERROR_CODES.invalidDraft
        );
      }
      res.json({ task: setTaskEnabled(task.id, enabled, new Date()) });
    })
  );

  router.post(
    '/:id/run',
    asyncHandler('TASK', 'Error running task', (req, res) => {
      const task = ownTask(req);
      if (!runTaskNow(task.id)) {
        throw new AppError(
          409,
          'Task is running or finished',
          TASK_ERROR_CODES.runningOrFinished
        );
      }
      res.status(202).json({});
    })
  );

  router.delete(
    '/:id',
    asyncHandler('TASK', 'Error deleting task', (req, res) => {
      deleteTask(ownTask(req).id);
      res.status(204).end();
    })
  );

  return router;
}
