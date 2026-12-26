/** @fileoverview 形象卡片，立绘列表与背景图管理 */

import React, { useState } from 'react';
import { VenetianMask } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { HoverDeleteButton } from '../ui/HoverDeleteButton';
import { ImagePreviewOverlay } from '../ui/ImagePreviewOverlay';
import { ImageAddTile } from '../ui/ImageAddTile';
import { Card } from '../ui/Card';
import { LabelWithTooltip } from '../common/LabelWithTooltip';
import { PoseImageCardList } from './PoseImageCardList';
import type { PoseImage } from '../../types/agent';

interface AppearanceCardProps {
  agentId: string | null;
  poseImages: PoseImage[];
  onPoseAdd: (file: File, dataUrl: string, name: string) => void;
  onPoseRemove: (index: number) => void;
  onPoseRename: (index: number, newName: string) => void;
  bgPreviewUrl?: string;
  onBgUpload: (file: File, dataUrl: string) => void;
  onBgRemove: () => void;
  onBgPreviewError: () => void;
}

/** 背景文件在本卡片内读取为 base64 后上抛，放大预览状态自持。 */
export const AppearanceCard: React.FC<AppearanceCardProps> = ({
  agentId,
  poseImages,
  onPoseAdd,
  onPoseRemove,
  onPoseRename,
  bgPreviewUrl,
  onBgUpload,
  onBgRemove,
  onBgPreviewError,
}) => {
  const { t } = useTranslation();
  const [bgPreviewOpen, setBgPreviewOpen] = useState(false);

  return (
    <Card title={t('agentEditor.appearance')} icon={VenetianMask}>
      <div className="flex flex-col gap-4">
        <div>
          <LabelWithTooltip
            label={t('agentEditor.poseImage')}
            tooltip={t('agentEditor.poseTooltip')}
            className="mb-2 text-body"
          />
          <PoseImageCardList
            images={poseImages}
            onAdd={onPoseAdd}
            onRemove={onPoseRemove}
            onRename={onPoseRename}
            agentId={agentId}
          />
        </div>

        <div>
          <LabelWithTooltip
            label={t('agentEditor.backgroundImage')}
            tooltip={t('agentEditor.bgTooltip')}
            className="mb-2 text-body"
          />
          {bgPreviewUrl ? (
            <div className="group relative inline-block">
              <div
                className="relative cursor-pointer overflow-hidden rounded-lg"
                style={{ width: 90, height: 160 }}
                onClick={() => setBgPreviewOpen(true)}
              >
                <img
                  src={bgPreviewUrl}
                  alt=""
                  className="h-full w-full object-cover"
                  onError={onBgPreviewError}
                />
              </div>
              <HoverDeleteButton
                variant="dark"
                className="absolute right-1 top-1"
                onClick={onBgRemove}
              />
              {bgPreviewOpen && (
                <ImagePreviewOverlay
                  src={bgPreviewUrl}
                  onClose={() => setBgPreviewOpen(false)}
                />
              )}
            </div>
          ) : (
            <ImageAddTile width={90} height={160} onPick={onBgUpload} />
          )}
        </div>
      </div>
    </Card>
  );
};
