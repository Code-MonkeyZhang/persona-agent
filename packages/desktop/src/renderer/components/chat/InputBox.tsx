/**
 * @fileoverview 聊天输入框组件，负责用户消息的输入、编辑和发送。
 * 附件入口有加号选择器、聊天区拖放和文件粘贴三条，全部汇到 addFiles 共用上限与过滤。
 * 过线的长文本粘贴收成草稿卡，内容内联随正文一起发送，不占附件名额。
 * 空正文仅附件或仅长文本卡也是合法消息。
 */

import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  EyeOff,
  FileText,
  Loader2,
  Plus,
  RotateCw,
  Square,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Gallery, Item } from 'react-photoswipe-gallery';
import { cn } from '../../lib/utils';
import { useChatInput } from '../../hooks/useChatInput';
import { useAttachments } from '../../hooks/useAttachments';
import { useChatPaste } from '../../hooks/useChatPaste';
import { useLongTextDrafts } from '../../hooks/useLongTextDrafts';
import {
  fileExtOf,
  formatFileSize,
  getAttachmentPresentation,
  previewItemProps,
  MAX_ATTACHMENTS,
  MAX_ATTACH_BYTES,
} from '../../lib/attachments';
import { longTextTitle, type LongTextDraft } from '../../lib/longText';
import { ModelSelector } from '../common/ModelSelector';
import { WorkspaceSelector } from '../common/WorkspaceSelector';
import { ContextUsageShell } from './ContextUsageShell';
import { HoverDeleteButton } from '../ui/HoverDeleteButton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/Dialog';
import type { ModelConfig } from '@persona/shared';
import type { ProviderStatus } from '../../lib/api';
import type { UIAttachment } from '../../types/chat';
import { useChatStore } from '../../stores/chatStore';
import { toast } from '../../stores/toastStore';
import { logger } from '../../lib/logger';
import { Button } from '../ui/Button';

interface InputBoxProps {
  onSend: (message: string, attachments: UIAttachment[]) => void;
  onAbort?: () => void;
  isLoading?: boolean;
  disabled?: boolean;
  providers: ProviderStatus[];
  currentModelId: string;
  currentProviderId: string | undefined;
  /** Agent 默认模型所在的供应商，模型选择器据此把它排在第二段 */
  agentDefaultProviderId?: string;
  workspacePath: string | undefined;
  /** 点选模型后一次回传供应商与模型，两者始终成对来自同一次点选 */
  onModelChange: (selection: ModelConfig) => void;
  onWorkspaceChange: (path: string | undefined) => void;
}

/** 对外暴露的注入口：聊天区拖放松手后从 App 经此走同一条 addFiles */
export interface InputBoxRef {
  addDroppedFiles: (files: File[]) => void;
}

/** 草稿区图片缩略图：64px 方块，发送期 uploading 转圈遮罩、error 红色蒙层点击重试，hover 出删除
 *  点击经 PhotoSwipe 打开大图预览；失败态不给点开 */
function AttachThumb({
  image,
  onRemove,
  onRetry,
}: {
  image: UIAttachment;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  const { t } = useTranslation();
  const previewable = image.status !== 'error';
  return (
    <Item {...previewItemProps(image)}>
      {({ ref, open }) => (
        <div
          ref={ref}
          onClick={previewable ? open : undefined}
          className={cn(
            'group relative w-16 h-16 rounded-lg overflow-hidden border border-border shrink-0',
            previewable && 'cursor-zoom-in'
          )}
        >
          <img
            src={image.url}
            alt={image.name}
            className="w-full h-full object-cover"
          />
          {image.status === 'uploading' && (
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
              <Loader2 className="w-4 h-4 text-white animate-spin" />
            </div>
          )}
          {image.status === 'error' && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRetry(image.id);
              }}
              title={t('inputBox.retryUpload')}
              className="absolute inset-0 bg-destructive/60 flex items-center justify-center"
            >
              <RotateCw className="w-4 h-4 text-white" />
            </button>
          )}
          <HoverDeleteButton
            className="absolute top-0.5 right-0.5"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(image.id);
            }}
          />
        </div>
      )}
    </Item>
  );
}

/** 草稿区文件卡：与图片缩略图同高的定宽横卡，图标槽按扩展名取预设
 *  发送期 uploading 整卡蒙层转圈，error 红色蒙层点击重试，元信息行为扩展名加点号加可读大小 */
function FileChip({
  file,
  onRemove,
  onRetry,
}: {
  file: UIAttachment;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  const { t } = useTranslation();
  const preset = getAttachmentPresentation(file.name);
  const Icon = preset.icon;
  return (
    <div
      className={cn(
        'group relative flex w-56 h-16 items-center gap-2.5 rounded-lg border border-border bg-background pl-2 pr-3 shrink-0',
        file.status === 'error' && 'border-destructive/40'
      )}
    >
      <div
        className={cn(
          'w-10 h-10 rounded-md flex items-center justify-center shrink-0',
          preset.iconClassName
        )}
      >
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0 flex-1" title={file.name}>
        <div className="text-caption font-medium truncate">{file.name}</div>
        <div className="text-micro text-muted-foreground">
          {fileExtOf(file.name)} · {formatFileSize(file.bytes)}
        </div>
      </div>
      {file.status === 'uploading' && (
        <div className="absolute inset-0 rounded-lg bg-background/60 flex items-center justify-center">
          <Loader2 className="w-4 h-4 text-muted-foreground animate-spin" />
        </div>
      )}
      {file.status === 'error' && (
        <button
          onClick={() => onRetry(file.id)}
          title={t('inputBox.retryUpload')}
          className="absolute inset-0 rounded-lg bg-destructive/10 flex items-center justify-center"
        >
          <RotateCw className="w-4 h-4 text-destructive" />
        </button>
      )}
      <HoverDeleteButton
        className="absolute -top-1.5 -right-1.5"
        onClick={(e) => {
          e.stopPropagation();
          onRemove(file.id);
        }}
      />
    </div>
  );
}

/** 草稿区长文本卡：与文件卡等高同构，灰阶图标加一行标题，标题是内容开头的截断
 *  点卡片打开全文预览，hover 出删除，卡片里的内容不改也不能还原回正文
 *  内容内联保存不走附件链路，不占二十个附件的数量上限 */
function LongTextChip({
  draft,
  onRemove,
  onPreview,
}: {
  draft: LongTextDraft;
  onRemove: (id: string) => void;
  onPreview: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="group relative flex w-56 h-16 items-center rounded-lg border border-border bg-background pl-2 pr-3 shrink-0">
      <button
        type="button"
        onClick={() => onPreview(draft.id)}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <span className="w-10 h-10 rounded-md bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
          <FileText className="w-5 h-5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-caption font-medium">
          {longTextTitle(draft.text, t('inputBox.pastedTextName'))}
        </span>
      </button>
      <HoverDeleteButton
        variant="light"
        className="absolute top-0.5 right-0.5"
        onClick={() => onRemove(draft.id)}
      />
    </div>
  );
}

/**
 * 聊天输入框组件
 *
 * 提供消息输入、附件草稿、模型选择、工作目录选择和消息发送功能。
 * 文本框支持多行输入和自动高度调节，按 Enter 发送，Shift+Enter 换行。
 *
 * @param props - 组件属性，参见 {@link InputBoxProps}
 * @returns 渲染的输入框 JSX 元素
 */
export const InputBox = forwardRef<InputBoxRef, InputBoxProps>(
  function InputBox(
    {
      onSend,
      onAbort,
      isLoading,
      disabled,
      providers,
      currentModelId,
      currentProviderId,
      agentDefaultProviderId,
      workspacePath,
      onModelChange,
      onWorkspaceChange,
    },
    ref
  ) {
    const { t } = useTranslation();
    const connectionStatus = useChatStore((s) => s.connectionStatus);
    const fileInputRef = useRef<HTMLInputElement>(null);

    /** 断开与重连期间发送不可能成功，禁用输入与发送并切换占位文案 */
    const connBlocked =
      connectionStatus === 'disconnected' ||
      connectionStatus === 'reconnecting';

    const attachments = useAttachments({
      onLimitReached: () =>
        toast.info(t('inputBox.attachmentLimit', { max: MAX_ATTACHMENTS })),
      onOversize: () =>
        toast.info(
          t('inputBox.fileOversize', {
            size: MAX_ATTACH_BYTES / 1024 / 1024,
          })
        ),
    });

    const longTexts = useLongTextDrafts();
    /** 正在看全文的那张卡，关掉弹窗时清空 */
    const [previewId, setPreviewId] = useState<LongTextDraft['id'] | null>(
      null
    );

    /** 模型能力来自 providers 接口的 visionModelIds，非视觉模型对图片只做横幅提示不拦截发送 */
    const modelNoVision = (() => {
      const provider = providers.find((p) => p.id === currentProviderId);
      if (!provider?.visionModelIds) return false;
      return !provider.visionModelIds.includes(currentModelId);
    })();
    const hasImageDraft = attachments.items.some((i) => i.kind === 'image');
    /** 附件卡与长文本卡合起来有没有草稿，草稿条画不画、空正文能不能发都看它 */
    const hasCards =
      attachments.items.length > 0 || longTexts.drafts.length > 0;

    useImperativeHandle(
      ref,
      () => ({
        addDroppedFiles: (files) => {
          void attachments.addFiles(files);
        },
      }),
      [attachments]
    );

    /** 发送流程：上传期间再点发送提示稍等，附件先压缩再统一起传，
     *  全部成功才进消息并清空草稿，有失败保留草稿与正文等用户重试或删除。
     *  消息用 uploadAll 的返回值组装，上传落定的哈希与元数据不在旧快照里读。
     *  长文本卡的内容接在正文后面一起发，同样在成功后才清空 */
    const handleSend = useCallback(
      async (content: string): Promise<boolean> => {
        if (attachments.isUploading) {
          logger.info('Send blocked, attachments uploading');
          toast.info(t('inputBox.attachmentUploading'));
          return false;
        }
        const settled = await attachments.uploadAll();
        if (!settled) {
          logger.warn('Send blocked, attachment upload failed');
          toast.info(t('inputBox.sendUploadFailed'));
          return false;
        }
        const text = longTexts.mergeText(content);
        logger.info('Send delivered', {
          textLength: text.length,
          attachments: settled.length,
          longTextCards: longTexts.drafts.length,
        });
        onSend(text, settled);
        attachments.clear();
        longTexts.clear();
        return true;
      },
      [onSend, attachments, t, longTexts]
    );

    const { input, textareaRef, handleChange, handleKeyDown, send } =
      useChatInput({
        maxHeight: 200,
        onSend: handleSend,
        allowEmptySend: () => hasCards,
      });

    /** 粘贴截图与文件走附件，过线的长文本收成草稿卡，分流在 useChatPaste */
    const handlePaste = useChatPaste({
      onFiles: attachments.addFiles,
      onLongText: longTexts.add,
    });

    const canSend =
      (input.trim().length > 0 || hasCards) &&
      !attachments.isUploading &&
      !attachments.hasError &&
      !disabled &&
      !connBlocked;

    const preview = longTexts.drafts.find((d) => d.id === previewId) ?? null;

    return (
      <div className="px-4 pb-4">
        {/* 输入框容器：常驻激活态，白底加淡描边，不随焦点切换 */}
        <div className="relative flex flex-col rounded-[24px] ring-1 ring-foreground/20 bg-background shadow-none">
          {/* 非视觉模型遇图片草稿的黄色横幅，替换发生在请求侧 */}
          {modelNoVision && hasImageDraft && (
            <div className="mx-3 mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">
              <EyeOff className="h-4 w-4 shrink-0" />
              <span>{t('inputBox.modelNoVision')}</span>
            </div>
          )}

          {/* 草稿条：长文本卡排在最前，后面是图片缩略图与文件卡混排，图片可点开大图 */}
          {hasCards && (
            <div className="flex flex-wrap gap-2 px-3 pt-3">
              {longTexts.drafts.map((draft) => (
                <LongTextChip
                  key={draft.id}
                  draft={draft}
                  onRemove={longTexts.remove}
                  onPreview={setPreviewId}
                />
              ))}
              <Gallery>
                {attachments.items.map((item) =>
                  item.kind === 'image' ? (
                    <AttachThumb
                      key={item.id}
                      image={item}
                      onRemove={attachments.remove}
                      onRetry={attachments.retry}
                    />
                  ) : (
                    <FileChip
                      key={item.id}
                      file={item}
                      onRemove={attachments.remove}
                      onRetry={attachments.retry}
                    />
                  )
                )}
              </Gallery>
            </div>
          )}

          <div className={cn('px-3 pb-1', hasCards ? 'pt-1' : 'pt-3')}>
            <textarea
              ref={textareaRef}
              value={input}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              disabled={disabled || connBlocked}
              placeholder={
                connBlocked
                  ? t('inputBox.placeholderDisconnected')
                  : t('inputBox.placeholder')
              }
              rows={1}
              className="w-full bg-transparent resize-none focus:outline-none text-content text-foreground placeholder:text-placeholder min-h-[30px] disabled:cursor-not-allowed"
              style={{ maxHeight: '200px' }}
            />
          </div>

          {/* 底部工具栏：左侧为功能按钮，右侧为发送按钮 */}
          <div className="flex items-center justify-between px-2 pb-2 pt-1">
            <div className="flex items-center gap-1">
              <Button
                onClick={() => fileInputRef.current?.click()}
                title={t('inputBox.addAttachment')}
                variant="ghost"
                size="icon"
                className="rounded-lg text-muted-foreground hover:bg-muted duration-150"
              >
                <Plus size={18} />
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) attachments.addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <WorkspaceSelector
                value={workspacePath}
                onChange={onWorkspaceChange}
                disabled={false}
                compact
              />
              <ModelSelector
                providers={providers}
                modelId={currentModelId}
                providerId={currentProviderId}
                agentDefaultProviderId={agentDefaultProviderId}
                onChange={onModelChange}
                compact
              />
              {/* 上下文占用小壳，点按触发手动压缩 */}
              <ContextUsageShell />
            </div>

            {/* 发送与停止并存：生成中发送变为插话排队，停止独立中止当前回合 */}
            <div className="flex items-center gap-1.5">
              {isLoading && onAbort && (
                <Button
                  onClick={() => onAbort?.()}
                  title={t('inputBox.stopGeneration')}
                  size="icon"
                  className="rounded-lg bg-destructive/10 text-destructive hover:bg-destructive/20 transition-all duration-200"
                >
                  <Square className="w-3 h-3 fill-current" />
                </Button>
              )}
              <Button
                onClick={() => canSend && send()}
                disabled={!canSend}
                title={
                  isLoading
                    ? t('inputBox.queueMessage')
                    : t('inputBox.sendMessage')
                }
                size="icon"
                className={cn(
                  'rounded-lg transition-all duration-200 disabled:pointer-events-auto',
                  canSend
                    ? 'active:scale-95'
                    : 'bg-muted/50 text-muted-foreground/40 cursor-not-allowed'
                )}
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4.5 10.5L12 3m0 0l7.5 7.5M12 3v18"
                  />
                </svg>
              </Button>
            </div>
          </div>
        </div>

        {/* 长文本卡的全文预览，只能看不能改，弹窗整体最高半个视口，正文区滚动 */}
        <Dialog
          open={previewId !== null}
          onOpenChange={(open) => {
            if (!open) setPreviewId(null);
          }}
        >
          <DialogContent className="flex max-h-[50vh] max-w-xl flex-col">
            <DialogHeader className="shrink-0 pr-6">
              <DialogTitle className="truncate text-title-section font-semibold leading-none tracking-tight">
                {preview
                  ? longTextTitle(preview.text, t('inputBox.pastedTextName'))
                  : ''}
              </DialogTitle>
              <DialogDescription className="text-content text-muted-foreground">
                {preview
                  ? t('inputBox.longTextChars', { count: preview.text.length })
                  : ''}
              </DialogDescription>
            </DialogHeader>
            <pre className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-caption text-foreground">
              {preview?.text}
            </pre>
          </DialogContent>
        </Dialog>
      </div>
    );
  }
);
