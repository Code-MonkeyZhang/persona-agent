/**
 * @fileoverview 聊天消息列表组件，基于 react-virtuoso 实现虚拟滚动，支持滚动位置缓存与恢复。
 */

import React, {
  useRef,
  useState,
  useEffect,
  useImperativeHandle,
  useCallback,
  useMemo,
  memo,
} from 'react';
import {
  Virtuoso,
  type VirtuosoHandle,
  type StateSnapshot,
} from 'react-virtuoso';
import { useTranslation } from 'react-i18next';
import { Gallery, Item } from 'react-photoswipe-gallery';
import type { UIMessage, UIAttachment } from '../../types/chat';
import type { AgentConfig } from '../../types/agent';
import { cn } from '../../lib/utils';
import { logger } from '../../lib/logger';
import { toast } from '../../stores/toastStore';
import { useSettingsStore } from '../../stores/settingsStore';
import {
  fileExtOf,
  formatFileSize,
  getAttachmentPresentation,
  previewItemProps,
} from '../../lib/attachments';
import { CopyButton } from '../ui/CopyButton';
import { CollapsedThoughtProcess } from './CollapsedThoughtProcess';
import { Markdown } from '../common/Markdown';
import { AgentAvatar } from '../common/AgentAvatar';
import { ScrollToBottomButton } from './ScrollToBottomButton';
import {
  setScrollPosition,
  getScrollPosition,
  hasScrollPosition,
} from '../../stores/scrollPositionCache';

export interface MessageListRef {
  scrollToBottom: (behavior?: ScrollBehavior) => void;
}

interface MessageItemProps {
  message: UIMessage;
  agent: AgentConfig | null;
}

/** 气泡图片网格：单图保原始比例封顶显示，两图及以上为 132 像素方块网格
 *  点击经 PhotoSwipe 打开大图，多图左右切换滚轮缩放 */
function MessageImages({ images }: { images: UIAttachment[] }) {
  if (images.length === 1) {
    const img = images[0]!;
    return (
      <Gallery>
        <Item {...previewItemProps(img)}>
          {({ ref, open }) => (
            <img
              ref={ref}
              src={img.url}
              alt={img.name}
              onClick={open}
              className="h-auto max-h-60 w-auto max-w-xs cursor-zoom-in rounded-xl object-cover"
            />
          )}
        </Item>
      </Gallery>
    );
  }
  return (
    <Gallery>
      <div className="flex max-w-[279px] flex-wrap justify-end gap-1.5">
        {images.map((img) => (
          <Item key={img.id} {...previewItemProps(img)}>
            {({ ref, open }) => (
              <img
                ref={ref}
                src={img.url}
                alt={img.name}
                onClick={open}
                className="h-[132px] w-[132px] cursor-zoom-in rounded-xl object-cover"
              />
            )}
          </Item>
        ))}
      </div>
    </Gallery>
  );
}

/** 用户消息文件卡行：图标加文件名加元信息，与草稿区 FileChip 同构保证视觉连续
 *  点击按哈希经主进程附件缓存打开，系统默认应用接手 */
function MessageFiles({ files }: { files: UIAttachment[] }) {
  const { t } = useTranslation();

  const handleOpen = async (file: UIAttachment) => {
    if (!file.hash) return;
    const result = await window.api?.attachmentOpen(file.hash, file.name);
    if (result && !result.ok) {
      logger.warn('File attachment open failed', {
        name: file.name,
        hash: file.hash,
        error: result.error,
      });
      toast.error(t('messageList.downloadFailed'));
    }
  };

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {files.map((file) => {
        const preset = getAttachmentPresentation(file.name);
        const Icon = preset.icon;
        return (
          <button
            key={file.id}
            onClick={() => void handleOpen(file)}
            title={t('messageList.downloadFile')}
            className="flex h-12 items-center gap-2.5 rounded-lg border border-border bg-background pl-2 pr-3 text-left text-foreground transition-colors hover:bg-muted"
          >
            <span
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
                preset.iconClassName
              )}
            >
              <Icon className="h-4 w-4" />
            </span>
            <span className="w-40 min-w-0">
              <span
                className="block truncate text-caption font-medium"
                title={file.name}
              >
                {file.name}
              </span>
              <span className="block text-micro text-muted-foreground">
                {fileExtOf(file.name)} · {formatFileSize(file.bytes)}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 用户消息附件区：渲染在气泡内部文字下方，图片网格在上、文件卡行在下
 *  气泡底色承载插话灰态与蓝态，附件层随气泡整体变色无需单独处理 */
function MessageAttachments({ attachments }: { attachments: UIAttachment[] }) {
  const images = attachments.filter((a) => a.kind === 'image');
  const files = attachments.filter((a) => a.kind === 'file');
  return (
    <div className="flex flex-col gap-2">
      {images.length > 0 && <MessageImages images={images} />}
      {files.length > 0 && <MessageFiles files={files} />}
    </div>
  );
}

/**
 * 单条消息渲染组件，Chatbox 风格气泡布局：
 * - 用户消息：蓝色背景右对齐，无头像，身份由气泡方向表达
 * - 助手消息：灰色背景左对齐，AgentAvatar 头像，气泡上方展示角色名与思考过程
 * - 错误消息：红色背景左对齐
 * hover 时显示复制按钮
 * 包了 memo，消息对象与角色对象不变时跳过渲染，步骤事件不再让历史消息重跑
 */
const MessageItem = memo(function MessageItem({
  message,
  agent,
}: MessageItemProps) {
  const { t } = useTranslation();
  const isUser = message.type === 'user';
  const isError = message.type === 'error';
  const isAssistant = message.type === 'assistant';
  const thoughtProcessVisible = useSettingsStore(
    (s) => s.thoughtProcessVisible
  );

  const hasThoughts = message.thoughts && message.thoughts.length > 0;
  const hasContent = message.content.trim().length > 0;
  const hasAttachments = isUser && (message.attachments?.length ?? 0) > 0;
  // 定时任务触发的消息在气泡正文上面多一行小字标签，说明这一条是哪个任务发的
  const taskLabel =
    isUser && message.source === 'task' && message.sourceName
      ? `${t('tasks.triggerLabel')} · ${message.sourceName}`
      : null;

  return (
    <div
      className={cn(
        'flex w-full gap-2.5 px-6 pb-3',
        isUser ? 'flex-row-reverse' : ''
      )}
    >
      {!isUser && agent && (
        <AgentAvatar agent={agent} size="sm" className="mt-0.5 shrink-0" />
      )}

      {/* 内容区域：min-w-0 允许宽度缩到内容 min-content 以下，长代码行才能在块内横滚 */}
      <div
        className={cn(
          'group min-w-0 max-w-[85%]',
          isUser ? 'flex flex-col items-end' : 'flex flex-col items-start'
        )}
      >
        {/* 角色名：全强度标签与头像权重平衡，数据取实时绑定的 Agent，切换角色后即时跟随 */}
        {isAssistant && agent && (
          <span className="mb-1 text-body font-medium text-foreground">
            {agent.name}
          </span>
        )}

        {/* 思考过程：入口显隐由设置页开关控制，关掉只是不渲染，消息数据不动 */}
        {isAssistant && hasThoughts && thoughtProcessVisible && (
          <CollapsedThoughtProcess thoughts={message.thoughts!} />
        )}

        {/* 气泡：文字与附件同框文字上附件下，纯附件消息框里只有附件不出空框；
            待注入的插话为灰色草稿态，注入时灰转蓝平滑渐变 */}
        {(hasContent || hasAttachments) && (
          <div
            className={cn(
              'max-w-full rounded-2xl px-4 py-2.5 transition-colors duration-300',
              isUser &&
                (message.queued
                  ? 'bg-muted text-foreground/70'
                  : 'msg-bubble-user bg-primary text-primary-foreground'),
              isError &&
                'border border-destructive/30 bg-destructive/10 text-red-900',
              !isUser && !isError && 'bg-secondary text-foreground'
            )}
          >
            {taskLabel && (
              <div className="mb-1 text-[11px] leading-4 opacity-80">
                {taskLabel}
              </div>
            )}
            {hasContent && <Markdown content={message.content} />}
            {hasAttachments && (
              <div className={hasContent ? 'mt-2' : undefined}>
                <MessageAttachments attachments={message.attachments!} />
              </div>
            )}
          </div>
        )}

        <div
          className={cn(
            'mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100',
            isUser ? 'justify-end' : 'justify-start'
          )}
        >
          {hasContent && (
            <CopyButton
              text={message.content}
              className="flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
              title={t('messageList.copyContent')}
              onCopied={() => toast.success(t('messageList.copiedToClipboard'))}
              onError={() => toast.error(t('messageList.failedToCopy'))}
            />
          )}
        </div>
      </div>
    </div>
  );
});

/**
 * 列表顶部留白，头部组件定义在模块级，保证传给 Virtuoso 的 components 引用稳定。
 * 顶部为 LiveStrip 行档预留，行档高 h-9 加边线 1px 共 37px，加原留白 16px 得 53px，
 * 与底部输入浮层的 bottomPadding 机制对称，行档高度调整时此常量同步改。
 */
const STRIP_TOP_RESERVE = 53;
const ListHeader = () => <div style={{ height: STRIP_TOP_RESERVE }} />;

/** Virtuoso 的容器高度与视口外预留，放模块级保证引用稳定，父组件重渲染时 Virtuoso 不跟着重渲染 */
const VIRTUOSO_STYLE = { height: '100%' };
const INCREASE_VIEWPORT_BY = { top: 2000, bottom: 2000 };

interface MessageListProps {
  messages: UIMessage[];
  isLoading?: boolean;
  sessionId: string | null;
  hasAgent?: boolean;
  agent: AgentConfig | null;
  bottomPadding?: number;
}

/** 通过 forwardRef 暴露 scrollToBottom 给父组件 */
export const MessageList = React.forwardRef<MessageListRef, MessageListProps>(
  (
    {
      messages,
      isLoading,
      sessionId,
      hasAgent = true,
      agent,
      bottomPadding = 0,
    },
    ref
  ) => {
    const { t } = useTranslation();
    const virtuosoRef = useRef<VirtuosoHandle>(null);
    const [isAtBottom, setIsAtBottom] = useState(true);
    /** isAtBottom 的 ref 镜像，供滚动副作用读取而不进入依赖数组 */
    const isAtBottomRef = useRef(true);

    const handleAtBottomChange = useCallback((atBottom: boolean) => {
      isAtBottomRef.current = atBottom;
      setIsAtBottom(atBottom);
    }, []);

    /**
     * 滚动到最后一条消息的底部
     * - 用 scrollToIndex 而非 scrollTo(top: Infinity)：平滑动画期间虚拟列表
     *   会持续测量新条目改变总高度，后者会停在过时的目标位置，需要多次点击才能到底
     * - Virtuoso 的 behavior 不接受 'instant'，统一映射为 'auto'
     */
    const scrollToBottom = useCallback(
      (behavior: ScrollBehavior = 'instant') => {
        virtuosoRef.current?.scrollToIndex({
          index: 'LAST',
          align: 'end',
          behavior: behavior === 'smooth' ? 'smooth' : 'auto',
        });
      },
      []
    );

    useImperativeHandle(ref, () => ({ scrollToBottom }), [scrollToBottom]);

    const handleScrollToBottom = useCallback(() => {
      logger.info('Scroll-to-bottom button clicked');
      scrollToBottom('smooth');
    }, [scrollToBottom]);

    /** 列表底部留白，随 bottomPadding 记忆化，避免每次渲染新对象触发 Virtuoso 重渲染 */
    const ListFooter = useMemo(
      () => () => <div style={{ height: bottomPadding }} />,
      [bottomPadding]
    );

    /** 传给 Virtuoso 的组件表，随 ListFooter 记忆化，理由同上 */
    const virtuosoComponents = useMemo(
      () => ({ Header: ListHeader, Footer: ListFooter }),
      [ListFooter]
    );

    /** 行渲染函数只依赖角色对象，消息条目自身有 memo，未变的消息在父组件重渲染时直接跳过 */
    const renderItem = useCallback(
      (_index: number, message: UIMessage) => (
        <MessageItem key={message.id} message={message} agent={agent} />
      ),
      [agent]
    );

    /** 新消息到达时跟随滚底，仅在已处于底部时跟随，避免回翻历史被拽回底部 */
    useEffect(() => {
      if (!isAtBottomRef.current) return;
      requestAnimationFrame(() => {
        virtuosoRef.current?.scrollToIndex({
          index: 'LAST',
          align: 'end',
          behavior: 'smooth',
        });
      });
    }, [messages.length]);

    const saveScrollState = useCallback(
      (state: StateSnapshot) => {
        if (sessionId && state.ranges.length > 0) {
          setScrollPosition(sessionId, state);
        }
      },
      [sessionId]
    );

    useEffect(() => {
      const currentVirtuoso = virtuosoRef.current;
      return () => {
        currentVirtuoso?.getState((state) => {
          saveScrollState(state);
        });
      };
    }, [saveScrollState]);

    if (messages.length === 0 && !isLoading) {
      return (
        <div className="flex min-h-0 flex-1 items-start justify-center pt-[30vh] text-title-display font-semibold text-muted-foreground">
          <p>
            {hasAgent
              ? t('messageList.startConversation')
              : t('common.noAgent')}
          </p>
        </div>
      );
    }

    const cachedPosition = sessionId ? getScrollPosition(sessionId) : undefined;
    const hasCachedPosition = sessionId ? hasScrollPosition(sessionId) : false;

    return (
      <div className="relative min-h-0 flex-1">
        <Virtuoso
          ref={virtuosoRef}
          style={VIRTUOSO_STYLE}
          data={messages}
          followOutput="smooth"
          atBottomThreshold={100}
          atBottomStateChange={handleAtBottomChange}
          {...(hasCachedPosition && cachedPosition
            ? {
                restoreStateFrom: cachedPosition,
                initialScrollTop: cachedPosition.scrollTop,
              }
            : {
                initialTopMostItemIndex: messages.length - 1,
              })}
          increaseViewportBy={INCREASE_VIEWPORT_BY}
          components={virtuosoComponents}
          itemContent={renderItem}
        />
        <ScrollToBottomButton
          visible={!isAtBottom && messages.length > 0}
          onClick={handleScrollToBottom}
          bottomOffset={bottomPadding}
        />
      </div>
    );
  }
);
