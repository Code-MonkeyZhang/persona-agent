/**
 * @file src/renderer/components/common/ModelRow.tsx
 * @description 模型行，模型标、名字、容量徽章与看图图标的一种排法，聊天页的模型选择器与启动引导的可用模型清单共用
 */

import { useTranslation } from 'react-i18next';
import { Check, ScanEye } from 'lucide-react';
import type { ProviderStatus } from '../../lib/api';
import { tierOf } from '../../lib/contextTiers';
import { ModelMark } from './ProviderMark';

interface ModelRowProps {
  provider: ProviderStatus;
  modelId: string;
  /** 渲染右缘的对钩槽位，选中态由外层 SelectItem 的 data-state 驱动，只读的清单不传 */
  check?: boolean;
}

/**
 * 模型标贴左缘整行垂直居中，名字在上，容量徽章与看图图标在第二行与名字左缘对齐
 * 带对钩槽位时选中态由外层 SelectItem 的 data-state 驱动，对钩圆底只在选中行亮起，其余行留同宽空位
 */
export function ModelRow({ provider, modelId, check = false }: ModelRowProps) {
  const { t } = useTranslation();
  const contextWindow = provider.contextWindows?.[modelId];
  const hasVision = provider.visionModelIds?.includes(modelId) ?? false;
  return (
    <span className="flex w-full min-w-0 items-center gap-2.5">
      <ModelMark
        modelId={modelId}
        providerId={provider.id}
        name={provider.name}
        size={24}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          title={modelId}
          className="min-w-0 truncate font-mono text-foreground"
        >
          {modelId}
        </span>
        <span className="flex h-[18px] items-center gap-1.5">
          {contextWindow !== undefined && (
            <span className="inline-flex h-[18px] shrink-0 items-center rounded-full border border-zinc-300 bg-white px-[7px] text-micro font-medium tabular-nums text-muted-foreground">
              {tierOf(contextWindow)}
            </span>
          )}
          {hasVision && (
            <span
              role="img"
              aria-label={t('model.vision')}
              className="flex shrink-0"
            >
              <ScanEye className="h-3.5 w-3.5 text-muted-foreground" />
            </span>
          )}
        </span>
      </span>
      {check && (
        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full group-data-[state=checked]:bg-foreground/[0.08]">
          <Check
            className="h-[13px] w-[13px] text-foreground opacity-0 group-data-[state=checked]:opacity-100"
            strokeWidth={3}
          />
        </span>
      )}
    </span>
  );
}
