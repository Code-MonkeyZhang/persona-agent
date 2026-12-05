/**
 * @file src/renderer/components/settings/ChatSettingsForm.tsx
 * @description 聊天设置页，收压缩偏好、陪伴演出、小窗模式与消息四组
 * 压缩偏好的配置本体是服务端全局那份，呼吸、思考气泡与思考过程入口三个开关按设备本地存，小窗模式的四项也按设备本地存，界面归组在同一页
 */

import React, { useState } from 'react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { useTranslation } from 'react-i18next';
import { MINI_SCALE_OPTIONS } from '@shared/mini-window';
import { useConfigStore } from '../../stores/configStore';
import type { CompressionPrefs } from '../../stores/configStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { Switch } from '../ui/Switch';
import { Card } from '../ui/Card';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SettingRow } from '../common/SettingRow';
import { NumberInput } from '../agent-editor/NumberInput';

/**
 * 压缩偏好卡。自动压缩开关与阈值即时持久化到服务端 config 的 compression 节，
 * 失败回滚展示值。阈值行随开关联动收展，收起态卸载输入框不占焦点，
 * 行间距走内容内 padding 与行高一起收拢。
 */
function CompressionCard() {
  const { t } = useTranslation();
  const config = useConfigStore((s) => s.config);
  const updateField = useConfigStore((s) => s.updateField);
  const saveConfig = useConfigStore((s) => s.saveConfig);
  /** 阈值编辑草稿，null 表示跟随已存值，失焦提交 */
  const [thresholdDraft, setThresholdDraft] = useState<string | null>(null);
  if (!config) return null;
  const autoCompress = config.compression.autoCompress;
  const thresholdText = thresholdDraft ?? String(config.compression.threshold);

  const persist = async (next: CompressionPrefs) => {
    const prev = config.compression;
    updateField('compression', next);
    try {
      await saveConfig({ ...config, compression: next });
    } catch {
      updateField('compression', prev);
    }
  };

  /** 提交阈值草稿，钳制 1 到 100，解析失败或数值未变时丢弃草稿 */
  const commitThreshold = () => {
    if (thresholdDraft === null) return;
    setThresholdDraft(null);
    const parsed = parseInt(thresholdDraft, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(100, Math.max(1, Math.round(parsed)));
    if (clamped === config.compression.threshold) return;
    void persist({ ...config.compression, threshold: clamped });
  };

  return (
    <Card
      title={t('config.compression')}
      titleClassName="text-title-section font-semibold"
    >
      <div className="flex flex-col">
        <SettingRow
          label={t('config.autoCompress')}
          tooltip={t('config.autoCompressDesc')}
        >
          <Switch
            checked={autoCompress}
            onCheckedChange={(checked) =>
              void persist({ ...config.compression, autoCompress: checked })
            }
          />
        </SettingRow>
        <Collapsible.Root open={autoCompress}>
          <Collapsible.Content className="collapsible-content">
            <div className="pt-4">
              <SettingRow
                label={t('config.threshold')}
                tooltip={t('config.thresholdDesc')}
              >
                {/* 阈值是占用百分比，输入框右侧带单位 */}
                <div className="flex items-center gap-1.5">
                  <NumberInput
                    value={thresholdText}
                    onChange={setThresholdDraft}
                    onBlur={commitThreshold}
                    min={1}
                    max={100}
                  />
                  <span className="text-caption text-muted-foreground">%</span>
                </div>
              </SettingRow>
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      </div>
    </Card>
  );
}

/**
 * 小窗模式卡。立绘形态、小窗自己的呼吸、悬停显示与缩放四项都读 settingsStore，按设备本地留存
 * 立绘形态、呼吸和缩放存在 localStorage。悬停显示的事实在主进程，托盘的右键菜单也能改它，这边改了是报给主进程，那边改了主进程推回来
 * 呼吸动画那一行只管小窗，和演出卡里的那一行各管各的。缩放是五档里选一档，改了主进程立刻改窗口大小
 */
function MiniWindowCard() {
  const { t } = useTranslation();
  const miniSpriteCrop = useSettingsStore((s) => s.miniSpriteCrop);
  const setMiniSpriteCrop = useSettingsStore((s) => s.setMiniSpriteCrop);
  const miniBreathEnabled = useSettingsStore((s) => s.miniBreathEnabled);
  const setMiniBreathEnabled = useSettingsStore((s) => s.setMiniBreathEnabled);
  const miniHoverReveal = useSettingsStore((s) => s.miniHoverReveal);
  const setMiniHoverReveal = useSettingsStore((s) => s.setMiniHoverReveal);
  const miniScale = useSettingsStore((s) => s.miniScale);
  const setMiniScale = useSettingsStore((s) => s.setMiniScale);

  return (
    <Card
      title={t('config.miniWindow')}
      titleClassName="text-title-section font-semibold"
    >
      <div className="flex flex-col gap-4">
        <SettingRow
          label={t('config.miniSpriteCrop')}
          tooltip={t('config.miniSpriteCropDesc')}
        >
          <SegmentedControl
            value={miniSpriteCrop}
            onChange={setMiniSpriteCrop}
            aria-label={t('config.miniSpriteCrop')}
            options={[
              { value: 'half', label: t('config.miniSpriteHalf') },
              { value: 'contain', label: t('config.miniSpriteFull') },
            ]}
          />
        </SettingRow>
        <SettingRow
          label={t('config.breathAnimation')}
          tooltip={t('config.miniBreathDesc')}
        >
          <Switch
            checked={miniBreathEnabled}
            onCheckedChange={setMiniBreathEnabled}
          />
        </SettingRow>
        <SettingRow
          label={t('config.miniHoverReveal')}
          tooltip={t('config.miniHoverRevealDesc')}
        >
          <Switch
            checked={miniHoverReveal}
            onCheckedChange={setMiniHoverReveal}
          />
        </SettingRow>
        <SettingRow
          label={t('config.miniScale')}
          tooltip={t('config.miniScaleDesc')}
        >
          <SegmentedControl
            value={miniScale}
            onChange={setMiniScale}
            aria-label={t('config.miniScale')}
            options={MINI_SCALE_OPTIONS.map((value) => ({
              value,
              label: String(value),
            }))}
          />
        </SettingRow>
      </div>
    </Card>
  );
}

/**
 * 聊天设置表单组件，压缩偏好卡、演出卡、小窗模式卡与消息卡
 * 呼吸、思考气泡与思考过程入口三个开关绑定 settingsStore，按设备本地持久化，不进服务端
 */
export const ChatSettingsForm: React.FC = () => {
  const { t } = useTranslation();
  const thoughtProcessVisible = useSettingsStore(
    (s) => s.thoughtProcessVisible
  );
  const setThoughtProcessVisible = useSettingsStore(
    (s) => s.setThoughtProcessVisible
  );
  const breathEnabled = useSettingsStore((s) => s.breathEnabled);
  const setBreathEnabled = useSettingsStore((s) => s.setBreathEnabled);
  const thinkingBubbleEnabled = useSettingsStore(
    (s) => s.thinkingBubbleEnabled
  );
  const setThinkingBubbleEnabled = useSettingsStore(
    (s) => s.setThinkingBubbleEnabled
  );

  return (
    <div className="p-5 flex flex-col gap-4">
      <CompressionCard />

      <Card
        title={t('config.performance')}
        titleClassName="text-title-section font-semibold"
      >
        <div className="flex flex-col gap-4">
          {/* 呼吸动画开关：关掉后陪伴立绘完全静止，不按角色分 */}
          <SettingRow
            label={t('config.breathAnimation')}
            tooltip={t('config.breathAnimationDesc')}
          >
            <Switch
              checked={breathEnabled}
              onCheckedChange={setBreathEnabled}
            />
          </SettingRow>
          {/* 思考气泡开关：关掉后生成期间头顶不再冒思考气泡，情绪气泡照出，运行中拨动立即生效 */}
          <SettingRow
            label={t('config.thinkingBubble')}
            tooltip={t('config.thinkingBubbleDesc')}
          >
            <Switch
              checked={thinkingBubbleEnabled}
              onCheckedChange={setThinkingBubbleEnabled}
            />
          </SettingRow>
        </div>
      </Card>

      <MiniWindowCard />

      {/* 消息卡：思考过程入口开关，关掉只是不渲染入口，消息数据不动 */}
      <Card
        title={t('config.messages')}
        titleClassName="text-title-section font-semibold"
      >
        <div className="flex flex-col gap-4">
          <SettingRow
            label={t('config.thoughtProcess')}
            tooltip={t('config.thoughtProcessDesc')}
          >
            <Switch
              checked={thoughtProcessVisible}
              onCheckedChange={setThoughtProcessVisible}
            />
          </SettingRow>
        </div>
      </Card>
    </div>
  );
};
