/**
 * @file src/renderer/components/tasks/TasksView.tsx
 * @description 任务页，两列卡片流加新建与编辑共用的一个弹窗。
 * 一张卡片是一个任务，名称、开关、一行需求说明与一行时间，点卡片上开关以外的地方打开编辑弹窗，右上角的加号新建。
 * 列表状态在 taskStore，进入页面拉一次，之后由变更流整份覆盖，另一端和 Agent 改过的任务不用刷新就能看到。
 */
import { useEffect, useState } from 'react';
import { AlarmClock, Plus, StepForward } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TaskItem } from '@persona/shared';
import { useAgentStore } from '../../stores/agentStore';
import { useTaskStore } from '../../stores/taskStore';
import { setTaskEnabled } from '../../lib/api';
import { toast } from '../../stores/toastStore';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Switch';
import { TaskForm } from './TaskForm';
import {
  describeApiError,
  nextRunLabel,
  scheduleLabel,
  type Translate,
} from './taskShared';

/** 当前 Agent 没有任务时的返回值，用同一个引用避免每次渲染都触发重渲染 */
const NO_TASKS: TaskItem[] = [];

export function TasksView() {
  const { t } = useTranslation();
  const agentId = useAgentStore((s) => s.currentAgent?.id);
  const tasks = useTaskStore((s) =>
    agentId ? (s.tasksByAgent[agentId] ?? NO_TASKS) : NO_TASKS
  );
  const loading = useTaskStore((s) => (agentId ? s.loading[agentId] : false));
  const error = useTaskStore((s) => (agentId ? s.error[agentId] : null));
  const load = useTaskStore((s) => s.load);

  /** 弹窗状态，null 是关着，taskId 为 null 是新建，其余是要编辑的任务编号 */
  const [editor, setEditor] = useState<{ taskId: number | null } | null>(null);
  const editingTask =
    editor?.taskId == null
      ? null
      : (tasks.find((task) => task.id === editor.taskId) ?? null);
  // 要编辑的任务已经不在了时按列表处理，覆盖被另一端删掉与切换 Agent 两种情况
  const dialogOpen =
    editor !== null && (editor.taskId === null || editingTask !== null);

  useEffect(() => {
    if (agentId) void load(agentId);
  }, [agentId, load]);

  useEffect(() => setEditor(null), [agentId]);

  /** 开关立刻生效不走保存。变更流随后也会推同一份列表，这里重拉一次让它在任何连接状态下都到位 */
  const handleToggle = async (task: TaskItem, enabled: boolean) => {
    if (!agentId) return;
    try {
      await setTaskEnabled(agentId, task.id, enabled);
      await load(agentId);
    } catch (err) {
      toast.error(describeApiError(err, t));
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* 固定头部：标题与新建 */}
      <div className="shrink-0 border-b border-border px-6 pt-5 pb-4">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 text-title-page font-semibold text-foreground">
            <AlarmClock className="h-5 w-5 text-muted-foreground" />
            {t('tasks.pageTitle')}
          </h2>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('tasks.new')}
            onClick={() => setEditor({ taskId: null })}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* 滚动正文：两列卡片 */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {error ? (
          <p className="py-16 text-center text-body text-muted-foreground">
            {t('tasks.loadFailed')}
          </p>
        ) : (
          <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 xl:grid-cols-2">
            {tasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                t={t}
                onOpen={() => setEditor({ taskId: task.id })}
                onToggle={(enabled) => void handleToggle(task, enabled)}
              />
            ))}
            {/* 首次拉取还没回来时先不显示空态，免得闪一下 */}
            {tasks.length === 0 && !loading && (
              <div className="py-16 text-center xl:col-span-2">
                <p className="text-body text-foreground">{t('tasks.empty')}</p>
                <p className="mt-1 text-caption text-muted-foreground">
                  {t('tasks.emptyHint')}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {agentId && (
        <TaskForm
          agentId={agentId}
          task={editingTask}
          open={dialogOpen}
          onClose={() => setEditor(null)}
          onToggle={(enabled) =>
            editingTask ? handleToggle(editingTask, enabled) : Promise.resolve()
          }
        />
      )}
    </div>
  );
}

/**
 * 列表里的一张卡片：名称在左上角，开关在右上角，一行需求说明，分隔线下左边时间右边下一次执行。
 * 卡片不写状态，开着开关就是开的，关着的右边没有下一次执行。
 */
function TaskCard({
  task,
  t,
  onOpen,
  onToggle,
}: {
  task: TaskItem;
  t: Translate;
  onOpen: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const nextRun = nextRunLabel(task, t);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
      }}
      className="flex h-[140px] cursor-pointer flex-col rounded-xl border border-border bg-white p-5 transition-colors hover:border-primary/40"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-title-section font-semibold text-foreground">
          {task.name}
        </span>
        {/* 点开关不冒泡到卡片，只有开关以外的地方才打开编辑弹窗。结束的任务不能再打开，开关置灰 */}
        <span
          className="shrink-0"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Switch
            checked={task.status === 'active'}
            disabled={task.status === 'finished'}
            onCheckedChange={onToggle}
            aria-label={t('tasks.enabled')}
          />
        </span>
      </div>
      <p className="mt-1 truncate text-content text-muted-foreground">
        {task.prompt}
      </p>
      <div className="mt-auto border-t border-border pt-3 text-content tabular-nums text-muted-foreground">
        <div className="flex items-center justify-between gap-4">
          <span className="flex min-w-0 items-center gap-2">
            <AlarmClock className="h-4 w-4 shrink-0" />
            <span className="truncate">{scheduleLabel(task.schedule, t)}</span>
          </span>
          {/* 右边是下一次执行，前面的图标就是它的标识，不另写标题 */}
          {nextRun && (
            <span className="flex shrink-0 items-center gap-1.5">
              <StepForward className="h-4 w-4" />
              {nextRun}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
