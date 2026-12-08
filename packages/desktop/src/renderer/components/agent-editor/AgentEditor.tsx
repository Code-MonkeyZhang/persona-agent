/**
 * @file src/renderer/components/agent-editor/AgentEditor.tsx
 * @description Agent 编辑全页面组件，负责状态编排与保存流程，各配置分区拆分至同目录子卡片。
 * 表单状态不放在组件里，整体落在 viewStore.agentDraft，侧栏头部与离开守卫读同一份草稿。
 */

import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAgentStore } from '../../stores/agentStore';
import { useViewStore } from '../../stores/viewStore';
import {
  listProviders,
  getVoices,
  uploadAvatar,
  uploadPoseImage,
  deletePoseImage,
  renamePoseImage,
  uploadBackgroundImage,
  deleteBackgroundImage,
  listPoses,
  getBackgroundImageUrl,
  type ProviderStatus,
  type VoiceOption,
} from '../../lib/api';
import { ScrollArea } from '../ui/ScrollArea';
import { BackButton } from '../ui/BackButton';
import type { ModelConfig } from '@persona/shared';
import type {
  AgentConfigInput,
  AgentConfigUpdate,
  PoseImage,
} from '../../types/agent';
import { logger } from '../../lib/logger';
import { BasicInfoCard } from './BasicInfoCard';
import { AppearanceCard } from './AppearanceCard';
import { ModelConfigCard } from './ModelConfigCard';
import { VoiceCard } from './VoiceCard';
import { WorkspaceCard } from './WorkspaceCard';
import type { AvatarAgent } from '../common/AgentAvatar';
import { Button } from '../ui/Button';

interface AgentEditorProps {
  onDelete?: (id: string) => void;
}

/**
 * Agent 编辑全页面组件，以独立页面形式展示，支持创建新 Agent 或编辑已有 Agent。
 * 由 App 在 activeNav 为 agent-settings 时挂载，此时 viewStore.agentDraft 必然非空。
 * @param props.onDelete - 删除 Agent 回调
 */
export const AgentEditor: React.FC<AgentEditorProps> = ({ onDelete }) => {
  const { t } = useTranslation();
  const { createNewAgent, updateAgentById, refreshAgentById } = useAgentStore();
  const draft = useViewStore((s) => s.agentDraft);
  const closeAgentEditor = useViewStore((s) => s.closeAgentEditor);
  const patchAgentDraft = useViewStore((s) => s.patchAgentDraft);
  const hydrateAgentDraft = useViewStore((s) => s.hydrateAgentDraft);
  const requestLeaveAgentEditor = useViewStore(
    (s) => s.requestLeaveAgentEditor
  );

  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [voices, setVoices] = useState<VoiceOption[]>([]);

  /** 并行加载 Provider 列表和音色列表 */
  const loadOptions = async () => {
    try {
      const [providerData, voicesData] = await Promise.all([
        listProviders(),
        getVoices(),
      ]);
      setProviders(providerData);
      setVoices(voicesData);
    } catch (error) {
      logger.error('Failed to load options:', error);
    }
  };

  /**
   * 加载已有 Agent 的立绘清单与背景哈希，背景预览地址一并拼装。
   * 结果只写回仍指向同一 Agent 的草稿，用户已经切走时丢弃这次响应。
   */
  const loadPoseImages = async (agentId: string) => {
    let poseImages: PoseImage[] = [];
    let bgPreviewUrl: string | undefined;
    try {
      const { poses, backgroundHash } = await listPoses(agentId);
      poseImages = poses.map(({ name, hash }) => ({
        name,
        hash,
        status: 'existing' as const,
      }));
      bgPreviewUrl = backgroundHash
        ? getBackgroundImageUrl(agentId, backgroundHash)
        : undefined;
    } catch (error) {
      logger.error('Failed to load pose images:', error);
    }
    if (useViewStore.getState().agentDraft?.agentId !== agentId) return;
    hydrateAgentDraft({ poseImages, bgPreviewUrl });
  };

  useEffect(() => {
    loadOptions();
  }, []);

  /** 供应商列表到达后给新建态补上首个模型，这是默认值而非用户改动，不标记 dirty */
  const modelId = draft?.modelId;
  useEffect(() => {
    if (providers.length > 0 && modelId === '') {
      const firstProvider = providers[0];
      if (firstProvider && firstProvider.models.length > 0) {
        hydrateAgentDraft({
          provider: firstProvider.id,
          modelId: firstProvider.models[0],
        });
      }
    }
  }, [providers, modelId]);

  /** 已有 Agent 的立绘清单在挂载与切换目标时加载，新建态没有目标不加载 */
  const draftAgentId = draft?.agentId;
  useEffect(() => {
    if (draftAgentId) loadPoseImages(draftAgentId);
  }, [draftAgentId]);

  if (!draft) return null;

  /** 点选模型时一次写入供应商与模型，两者始终成对来自同一次点选 */
  const handleModelChange = ({ provider, model }: ModelConfig) =>
    patchAgentDraft({ provider, modelId: model });

  /** 暂存头像上传的 base64 预览与原始文件，保存时统一提交 */
  const handleAvatarUpload = (file: File, dataUrl: string) =>
    patchAgentDraft({ avatarPreviewUrl: dataUrl, pendingAvatarFile: file });

  /**
   * 处理立绘上传，加入待保存列表。
   * 若当前尚无名为 default 的立绘，自动将本次上传命名为 default，
   * 保证陪伴面板始终有默认立绘可显示；否则沿用文件名并去重。
   */
  const handlePoseAdd = (file: File, dataUrl: string, name: string) => {
    const hasDefault = draft.poseImages.some(
      (p) => p.status !== 'deleted' && p.name === 'default'
    );
    const finalName = hasDefault ? generatePoseName(name) : 'default';
    if (!hasDefault) {
      logger.info(`Auto-named new pose to default (original: ${name})`);
    }
    patchAgentDraft({
      poseImages: [
        ...draft.poseImages,
        { name: finalName, file, previewUrl: dataUrl, status: 'added' },
      ],
    });
  };

  const handlePoseRemove = (index: number) => {
    const item = draft.poseImages[index];
    patchAgentDraft({
      poseImages:
        item.status === 'added'
          ? draft.poseImages.filter((_, i) => i !== index)
          : draft.poseImages.map((p, i) =>
              i === index ? { ...p, status: 'deleted' as const } : p
            ),
    });
  };

  const handlePoseRename = (index: number, newName: string) =>
    patchAgentDraft({
      poseImages: draft.poseImages.map((p, i) => {
        if (i !== index) return p;
        return {
          ...p,
          name: newName,
          originalName:
            p.originalName ||
            (p.status === 'existing' ? p.name : p.originalName),
        };
      }),
    });

  /** 自动生成不重复的立绘名称 */
  const generatePoseName = (baseName: string): string => {
    const existing = new Set(
      draft.poseImages.filter((p) => p.status !== 'deleted').map((p) => p.name)
    );
    if (!existing.has(baseName)) return baseName;
    let i = 1;
    while (existing.has(`${baseName}_${i}`)) i++;
    return `${baseName}_${i}`;
  };

  /** 暂存背景图上传的 base64 预览与原始文件，保存时统一提交 */
  const handleBgUpload = (file: File, dataUrl: string) =>
    patchAgentDraft({
      bgPreviewUrl: dataUrl,
      pendingBgFile: file,
      bgDeleted: false,
    });

  /** 移除背景图预览与暂存文件，编辑已有 Agent 时标记待删除 */
  const handleBgRemove = () =>
    patchAgentDraft({
      bgPreviewUrl: undefined,
      pendingBgFile: null,
      bgDeleted: draft.agentId !== null,
    });

  /** 切换音色，清空音色时同步重置语音语言 */
  const handleVoiceChange = (v: string) =>
    patchAgentDraft(
      v === '' ? { voiceId: '', voiceLanguage: 'default' } : { voiceId: v }
    );

  /** 保存 Agent 配置及形象资源：先保存基本信息，再并行上传/删除/重命名立绘和背景图 */
  const handleSave = async () => {
    if (!draft.name.trim()) return;

    hydrateAgentDraft({ saving: true });
    try {
      let savedId = draft.agentId;
      /** 没选模型就不写默认模型，角色没有默认模型时聊天页会让用户先选一个 */
      const defaultModel = draft.modelId
        ? { provider: draft.provider, model: draft.modelId }
        : null;

      if (draft.agentId) {
        if (draft.pendingAvatarFile) {
          await uploadAvatar(draft.agentId, draft.pendingAvatarFile);
        }

        const input: AgentConfigUpdate = {
          name: draft.name.trim(),
          description: draft.description.trim() || undefined,
          defaultModel,
          systemPrompt: draft.systemPrompt,
          maxSteps: parseInt(draft.maxSteps) || 50,
          defaultWorkspacePath: draft.defaultWorkspacePath || '',
          voiceId: draft.voiceId || undefined,
          voiceLanguage: draft.voiceId ? draft.voiceLanguage : undefined,
        };
        await updateAgentById(draft.agentId, input);
      } else {
        const input: AgentConfigInput = {
          name: draft.name.trim(),
          description: draft.description.trim() || undefined,
          defaultModel,
          systemPrompt: draft.systemPrompt,
          skillNames: [],
          maxSteps: parseInt(draft.maxSteps) || 50,
          defaultWorkspacePath: draft.defaultWorkspacePath || '',
          voiceId: draft.voiceId || undefined,
          voiceLanguage: draft.voiceId ? draft.voiceLanguage : undefined,
        };
        const newAgent = await createNewAgent(input);
        savedId = newAgent?.id || null;

        if (newAgent && draft.pendingAvatarFile) {
          await uploadAvatar(newAgent.id, draft.pendingAvatarFile);
        }
      }

      /**
       * 并行执行所有待处理的形象资源操作。
       * 各操作独立互不依赖，用 Promise.all 并行发出以提高保存速度。
       */
      if (savedId) {
        const assetOps: Promise<unknown>[] = [];

        if (draft.pendingBgFile) {
          assetOps.push(uploadBackgroundImage(savedId, draft.pendingBgFile));
        }
        if (draft.bgDeleted) {
          assetOps.push(deleteBackgroundImage(savedId));
        }

        for (const pose of draft.poseImages) {
          if (pose.status === 'added' && pose.file) {
            assetOps.push(uploadPoseImage(savedId, pose.name, pose.file));
          }
          if (pose.status === 'deleted') {
            assetOps.push(
              deletePoseImage(savedId, pose.originalName || pose.name)
            );
          }
          if (
            pose.status === 'existing' &&
            pose.originalName &&
            pose.originalName !== pose.name
          ) {
            assetOps.push(
              renamePoseImage(savedId, pose.originalName, pose.name)
            );
          }
        }

        if (assetOps.length > 0) {
          await Promise.all(assetOps);
        }

        // 新建角色的 POST 响应早于形象上传，重取补正头像哈希
        if (!draft.agentId) {
          await refreshAgentById(savedId);
        }
      }

      logger.info(
        `[AgentEditor] saved: ${draft.agentId ? `edit ${draft.agentId}` : `create ${savedId}`}`
      );
      closeAgentEditor();
    } catch (error) {
      logger.error('Failed to save agent:', error);
    } finally {
      hydrateAgentDraft({ saving: false });
    }
  };

  /** 删除当前编辑的 Agent 并返回聊天页面 */
  const handleDelete = () => {
    if (draft.agentId && onDelete) {
      if (!confirm(t('agentEditor.confirmDelete'))) return;
      onDelete(draft.agentId);
      closeAgentEditor();
    }
  };

  const previewAgent: AvatarAgent = {
    id: draft.agentId ?? 'preview',
    name: draft.name || 'A',
    avatarHash: draft.avatarHash,
  };

  // 立绘展示列表：隐藏已删除项，default 立绘固定排在最前
  const visiblePoseImages = (() => {
    const visible = draft.poseImages.filter((p) => p.status !== 'deleted');
    const def = visible.find((p) => p.name === 'default');
    const rest = visible.filter((p) => p.name !== 'default');
    return def ? [def, ...rest] : rest;
  })();

  /** 将展示列表索引映射回完整 poseImages 数组的原始索引 */
  const poseActualIndex = (index: number) =>
    draft.poseImages.indexOf(visiblePoseImages[index]);

  return (
    <div className="h-full w-full flex flex-col bg-muted">
      <div className="shrink-0 flex items-center gap-2 px-5 h-[65px] border-b border-border bg-muted">
        <BackButton onClick={() => requestLeaveAgentEditor()} />
        <h1 className="text-title-page font-bold text-foreground">
          {draft.agentId
            ? t('agentEditor.editAgent')
            : t('agentEditor.addAgent')}
        </h1>
        <div className="flex-1" />
        <div className="flex gap-2">
          <Button
            onClick={() => requestLeaveAgentEditor()}
            variant="outline"
            size="sm"
            className="rounded-lg px-5 hover:bg-muted"
          >
            {t('common.cancel')}
          </Button>
          <Button
            onClick={handleSave}
            disabled={!draft.name.trim() || draft.saving}
            size="sm"
            className="rounded-lg px-5 bg-foreground text-background hover:bg-foreground/90 disabled:pointer-events-auto disabled:cursor-not-allowed"
          >
            {draft.saving
              ? t('common.saving')
              : draft.agentId
                ? t('agentEditor.save')
                : t('agentEditor.add')}
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-5 py-5">
            <div className="flex flex-col gap-4">
              <BasicInfoCard
                previewAgent={previewAgent}
                avatarPreviewUrl={draft.avatarPreviewUrl}
                name={draft.name}
                onNameChange={(name) => patchAgentDraft({ name })}
                description={draft.description}
                onDescriptionChange={(description) =>
                  patchAgentDraft({ description })
                }
                onAvatarUpload={handleAvatarUpload}
              />
              <AppearanceCard
                agentId={draft.agentId}
                poseImages={visiblePoseImages}
                onPoseAdd={handlePoseAdd}
                onPoseRemove={(idx) => handlePoseRemove(poseActualIndex(idx))}
                onPoseRename={(idx, newName) =>
                  handlePoseRename(poseActualIndex(idx), newName)
                }
                bgPreviewUrl={draft.bgPreviewUrl}
                onBgUpload={handleBgUpload}
                onBgRemove={handleBgRemove}
                onBgPreviewError={() =>
                  hydrateAgentDraft({ bgPreviewUrl: undefined })
                }
              />
              <ModelConfigCard
                providers={providers}
                provider={draft.provider}
                modelId={draft.modelId}
                onModelChange={handleModelChange}
                maxSteps={draft.maxSteps}
                onMaxStepsChange={(maxSteps) => patchAgentDraft({ maxSteps })}
                systemPrompt={draft.systemPrompt}
                onSystemPromptChange={(systemPrompt) =>
                  patchAgentDraft({ systemPrompt })
                }
              />
              <VoiceCard
                voices={voices}
                voiceId={draft.voiceId}
                onVoiceChange={handleVoiceChange}
                voiceLanguage={draft.voiceLanguage}
                onVoiceLanguageChange={(voiceLanguage) =>
                  patchAgentDraft({ voiceLanguage })
                }
              />
              <WorkspaceCard
                value={draft.defaultWorkspacePath}
                onChange={(defaultWorkspacePath) =>
                  patchAgentDraft({ defaultWorkspacePath })
                }
              />
              {draft.agentId && (
                <div className="flex justify-center pb-6">
                  <button
                    onClick={handleDelete}
                    className="text-body text-destructive/80 hover:text-destructive transition-colors"
                  >
                    {t('agentEditor.deleteAgent')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </ScrollArea>
      </div>
    </div>
  );
};
