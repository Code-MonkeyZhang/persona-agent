/**
 * @file src/renderer/components/tasks/TaskForm.tsx
 * @description 任务表单弹窗，新建与编辑共用，挂在任务页里。
 * 六块内容从上往下排：名称、需求说明、执行模型、执行会话、执行时间、过期时间，每块小标题在左上角，
 * 过期时间只有重复的任务才有。草稿是扁平的，切换重复方式时已经选好的值都留着，切回去不用重选。
 * 草稿只在弹窗从关到开时重置，开着的时候拨开关会让任务对象更新，那时不能冲掉没保存的输入。
 * 校验只在服务端，保存被拒绝时把错误码翻译成一句话写在底栏上方，表单自己只拦名称、需求说明和模型三条。
 * 编辑时标题右边有开关，拨了立刻生效不走保存，底栏左边多出立即执行与两步确认的删除。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TaskItem, TaskRepeatKind } from '@persona/shared';
import { useAgentStore } from '../../stores/agentStore';
import { useProviderStore } from '../../stores/providerStore';
import { useSessionStore } from '../../stores/sessionStore';
import { useTaskStore } from '../../stores/taskStore';
import { createTask, deleteTask, runTaskNow, updateTask } from '../../lib/api';
import { toast } from '../../stores/toastStore';
import { cn } from '../../lib/utils';
import { ModelSelector } from '../common/ModelSelector';
import { Button } from '../ui/Button';
import { Calendar } from '../ui/calendar';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../ui/Dialog';
import { Input } from '../ui/Input';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '../ui/Select';
import { Switch } from '../ui/Switch';
import { Textarea } from '../ui/Textarea';
import { TimeWheel } from '../ui/time-wheel';
import { useRegularSessions } from '../../hooks/useRegularSessions';
import {
  canSaveDraft,
  defaultDraft,
  describeApiError,
  draftOf,
  localDate,
  stampOf,
  toTaskDraft,
  weekdayName,
  type FormDraft,
} from './taskShared';

/** 名称的长度上限，输入框右侧的计数器用它，与服务端一致 */
const MAX_NAME = 50;
/** 重复方式的下拉顺序 */
const REPEAT_KINDS: TaskRepeatKind[] = ['once', 'daily', 'weekly', 'monthly'];
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
/** 分区标题的样式，各块共用 */
const SECTION_LABEL = 'text-caption text-muted-foreground';
/** 模型触发器的尺寸，比输入框矮一号靠左放，和设计稿一致 */
const MODEL_TRIGGER_CLASS = 'h-8 w-48';

/** 新建任务的默认模型是常驻聊天当前在用的，没有就取 Agent 的默认模型，两处都没有就是 null，用户先选一个 */
function defaultModelOf(agentId: string): FormDraft['model'] {
  const chat = useSessionStore
    .getState()
    .sessions.find(
      (session) => session.agentId === agentId && session.id.startsWith('chat')
    );
  return (
    chat?.model ??
    useAgentStore.getState().agents.find((a) => a.id === agentId)
      ?.defaultModel ??
    null
  );
}

/** 弹出层的触发器，长得和 Select 的框一样，点开浮出滚轮或日历 */
function FieldTrigger({
  value,
  open,
  onOpenChange,
  className,
  children,
}: {
  value: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 加在触发按钮上的布局类，比如让它在两列的格子里占满一行 */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-content ring-offset-background transition-colors hover:bg-accent focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
            className
          )}
        >
          <span className="min-w-0 truncate tabular-nums">{value}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      {children}
    </Popover>
  );
}

/** 每月几号的日期格子，七列排开 1 到 31，没有月份也没有星期，点一下选中并收起弹出层 */
function MonthDayGrid({
  value,
  onPick,
}: {
  value: number;
  onPick: (day: number) => void;
}) {
  return (
    <div className="grid grid-cols-7 gap-y-1 p-1">
      {MONTH_DAYS.map((day) => (
        <button
          key={day}
          type="button"
          onClick={() => onPick(day)}
          className={cn(
            'mx-auto flex h-9 w-9 items-center justify-center rounded-full text-content transition-colors',
            day === value
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-accent hover:text-accent-foreground'
          )}
        >
          {day}
        </button>
      ))}
    </div>
  );
}

interface TaskFormProps {
  agentId: string;
  /** null 表示新建 */
  task: TaskItem | null;
  open: boolean;
  /** 关掉弹窗回到列表 */
  onClose: () => void;
  /** 编辑时拨开关，立刻生效不走保存，和卡片上的开关是同一个动作 */
  onToggle: (enabled: boolean) => Promise<void>;
}

export function TaskForm({
  agentId,
  task,
  open,
  onClose,
  onToggle,
}: TaskFormProps) {
  const { t } = useTranslation();
  const load = useTaskStore((s) => s.load);
  const sessions = useSessionStore((s) => s.sessions);
  const providers = useProviderStore((s) => s.providers);
  const loadProviders = useProviderStore((s) => s.loadProviders);
  const regularSessions = useRegularSessions(sessions, agentId);

  const [draft, setDraft] = useState<FormDraft>(() =>
    task ? draftOf(task) : defaultDraft(defaultModelOf(agentId))
  );
  const [timeOpen, setTimeOpen] = useState(false);
  const [monthDayOpen, setMonthDayOpen] = useState(false);
  const [expiresOpen, setExpiresOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // 供应商列表只在第一次打开时拉，之后由设置页的改动经 store 刷新
  useEffect(() => {
    if (providers.length === 0) void loadProviders();
  }, [providers.length, loadProviders]);

  /**
   * 弹窗常驻在列表页里不卸载，草稿却只在第一次挂载时初始化。
   * 所以每次从关到开都按这次要编辑的任务重新铺一份草稿，同时收起上一次留下的面板、删除确认与错误提示。
   * 只在关到开的那一下重置，开着的时候拨开关会让任务对象更新，那时不能冲掉没保存的输入。
   */
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setDraft(task ? draftOf(task) : defaultDraft(defaultModelOf(agentId)));
      setTimeOpen(false);
      setMonthDayOpen(false);
      setExpiresOpen(false);
      setConfirmDelete(false);
      setSaveError(null);
    }
    wasOpen.current = open;
  }, [open, task, agentId]);

  const patch = (changes: Partial<FormDraft>) =>
    setDraft((d) => ({ ...d, ...changes }));

  const handleSave = async () => {
    const payload = toTaskDraft(draft);
    if (!payload || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (task) await updateTask(agentId, task.id, payload);
      else await createTask(agentId, payload);
      await load(agentId);
      onClose();
    } catch (error) {
      setSaveError(describeApiError(error, t));
    } finally {
      setSaving(false);
    }
  };

  /** 立即执行不改任务本身，成功与失败都只用 toast 说一声 */
  const handleRunNow = async () => {
    if (!task) return;
    try {
      await runTaskNow(agentId, task.id);
      toast.info(t('tasks.runNowAccepted'));
    } catch (error) {
      toast.error(describeApiError(error, t));
    }
  };

  /** 删除走两步确认，第一次点变成红字，第二次点才真删 */
  const handleDelete = async () => {
    if (!task) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await deleteTask(agentId, task.id);
      await load(agentId);
      onClose();
    } catch (error) {
      toast.error(describeApiError(error, t));
    }
  };

  /** 日期戳写成 2026 年 12 月 5 日，过期时间与不重复的日期用它 */
  const dateLabel = (stamp: string) => {
    const [year, month, day] = stamp.split('-');
    return t('tasks.date.full', { year, month, day });
  };
  const timeValue =
    draft.repeat === 'once'
      ? `${dateLabel(draft.date)} ${draft.time}`
      : draft.time;
  /** 每周与每月时第一行被星期或日期占满，时间独占第二行 */
  const timeSpansRow = draft.repeat === 'weekly' || draft.repeat === 'monthly';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/* 底栏已经有取消，右上角不再放关闭键，标题行右边只留给启用开关 */}
      <DialogContent
        hideClose
        className="max-h-[calc(100vh-48px)] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <DialogTitle>{task ? t('tasks.edit') : t('tasks.new')}</DialogTitle>
          {/* 开关本身已经说明意思，旁边不再写字。结束的任务不能再打开 */}
          {task && (
            <Switch
              checked={task.status === 'active'}
              disabled={task.status === 'finished'}
              onCheckedChange={(enabled) => void onToggle(enabled)}
              aria-label={t('tasks.enabled')}
            />
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label className={SECTION_LABEL} htmlFor="task-name">
            {t('tasks.name')}
          </label>
          <div className="relative">
            <Input
              id="task-name"
              maxLength={MAX_NAME}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder={t('tasks.namePlaceholder')}
              className="pr-14"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-caption tabular-nums text-muted-foreground">
              {draft.name.length}/{MAX_NAME}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <label className={SECTION_LABEL} htmlFor="task-prompt">
            {t('tasks.prompt')}
          </label>
          <Textarea
            id="task-prompt"
            value={draft.prompt}
            onChange={(e) => patch({ prompt: e.target.value })}
            placeholder={t('tasks.promptPlaceholder')}
          />
        </div>

        <div className="flex flex-col gap-2">
          <span className={SECTION_LABEL}>{t('tasks.model')}</span>
          <ModelSelector
            providers={providers}
            modelId={draft.model?.model ?? ''}
            providerId={draft.model?.provider}
            onChange={(model) => patch({ model })}
            className={MODEL_TRIGGER_CLASS}
          />
        </div>

        <div className="flex flex-col gap-2">
          <span className={SECTION_LABEL}>{t('tasks.session')}</span>
          <Select
            value={draft.target === 'resident' ? 'resident' : draft.sessionId}
            onValueChange={(value) =>
              patch(
                value === 'resident'
                  ? { target: 'resident' }
                  : { target: 'session', sessionId: value }
              )
            }
          >
            <SelectTrigger>
              <SelectValue placeholder={t('tasks.target.group')} />
            </SelectTrigger>
            <SelectContent>
              {/* 常驻聊天单独一组排在最上面，分隔线下面才是已有的会话 */}
              <SelectGroup>
                <SelectItem value="resident">
                  <span className="flex items-center gap-2">
                    <MessageCircle className="h-4 w-4 text-muted-foreground" />
                    {t('tasks.target.resident')}
                  </span>
                </SelectItem>
              </SelectGroup>
              {regularSessions.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel className="text-caption font-normal text-muted-foreground">
                      {t('tasks.target.group')}
                    </SelectLabel>
                    {regularSessions.map((session) => (
                      <SelectItem key={session.id} value={session.id}>
                        {session.title}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-2">
          <span className={SECTION_LABEL}>{t('tasks.schedule')}</span>
          <div className="grid grid-cols-2 gap-3">
            <Select
              value={draft.repeat}
              onValueChange={(value) =>
                patch({ repeat: value as TaskRepeatKind })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REPEAT_KINDS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {t(`tasks.repeat.${kind}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {draft.repeat === 'weekly' && (
              <Select
                value={String(draft.weekday)}
                onValueChange={(value) => patch({ weekday: Number(value) })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEEKDAYS.map((weekday) => (
                    <SelectItem key={weekday} value={String(weekday)}>
                      {weekdayName(weekday)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {draft.repeat === 'monthly' && (
              <FieldTrigger
                value={t('tasks.monthDayValue', { day: draft.monthDay })}
                open={monthDayOpen}
                onOpenChange={setMonthDayOpen}
              >
                <PopoverContent align="start" className="w-auto p-2">
                  <MonthDayGrid
                    value={draft.monthDay}
                    onPick={(day) => {
                      patch({ monthDay: day });
                      setMonthDayOpen(false);
                    }}
                  />
                </PopoverContent>
              </FieldTrigger>
            )}
            <FieldTrigger
              value={timeValue}
              open={timeOpen}
              onOpenChange={setTimeOpen}
              className={timeSpansRow ? 'col-span-2' : undefined}
            >
              <PopoverContent align="start" className="w-auto p-3">
                {/* 不重复的任务先在日历里挑一天，再用滚轮挑几点 */}
                {draft.repeat === 'once' && (
                  <Calendar
                    value={localDate(draft.date, draft.time)}
                    onChange={(date) => patch({ date: stampOf(date) })}
                    className="mx-auto mb-3 w-fit"
                  />
                )}
                <TimeWheel
                  value={draft.time}
                  onChange={(time) => patch({ time })}
                  className="mx-auto w-[260px]"
                />
              </PopoverContent>
            </FieldTrigger>
          </div>
        </div>

        {/* 过期时间单独一块，排在执行时间下面，日期框占满一行。重复的任务才有 */}
        {draft.repeat !== 'once' && (
          <div className="flex flex-col gap-2">
            <span className={SECTION_LABEL}>{t('tasks.expires')}</span>
            <FieldTrigger
              value={dateLabel(draft.expiresOn)}
              open={expiresOpen}
              onOpenChange={setExpiresOpen}
            >
              <PopoverContent align="start" className="w-auto p-2">
                <Calendar
                  value={localDate(draft.expiresOn, '00:00')}
                  onChange={(date) => patch({ expiresOn: stampOf(date) })}
                  className="mx-auto w-fit"
                />
              </PopoverContent>
            </FieldTrigger>
          </div>
        )}

        {/* 服务端的拒绝写在这里，不放 toast，用户的视线从保存键往上一点就能看到 */}
        {saveError && <p className="text-caption text-red-600">{saveError}</p>}

        <DialogFooter className="sm:justify-between">
          {task ? (
            <div className="flex items-center gap-2">
              {/* 结束的任务没有可执行的排程 */}
              <Button
                variant="outline"
                disabled={task.status === 'finished'}
                onClick={() => void handleRunNow()}
              >
                {t('tasks.runNow')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => void handleDelete()}
                onMouseLeave={() => setConfirmDelete(false)}
                className={cn(
                  'text-muted-foreground',
                  confirmDelete
                    ? 'text-red-600 hover:text-red-600'
                    : 'hover:text-red-600'
                )}
              >
                {confirmDelete ? t('tasks.deleteConfirm') : t('tasks.delete')}
              </Button>
            </div>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={!canSaveDraft(draft) || saving}
              onClick={() => void handleSave()}
            >
              {task ? t('tasks.save') : t('tasks.create')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
