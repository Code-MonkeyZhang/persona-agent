/**
 * @file src/renderer/components/settings/ChatSettingsForm.tsx
 * @description 聊天设置页，收压缩偏好、陪伴演出、小窗模式与消息四组
 * 压缩偏好的配置本体是服务端全局那份，呼吸、思考气泡与思考过程入口三个开关按设备本地存，小窗模式卡里的立绘形态、小窗呼吸与缩放三项也按设备本地存，界面归组在同一页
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

/** 一行一个开关，左边标签带提示，右边 Switch */
function SwitchRow({
  label,
  tooltip,
  checked,
  onCheckedChange,
}: {
  label: string;
  tooltip: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <SettingRow label={label} tooltip={tooltip}>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </SettingRow>
  );
}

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
        <SwitchRow
          label={t('config.autoCompress')}
          tooltip={t('config.autoCompressDesc')}
          checked={autoCompress}
          onCheckedChange={(checked) =>
            void persist({ ...config.compression, autoCompress: checked })
          }
        />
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
 * 小窗模式卡，六行
 * 小窗的开关、悬停显示与小窗置顶三项的事实在主进程，这里只是 settingsStore 里的镜像，这边改了是报给主进程，那边改了主进程推回来
 * 小窗那一行开走切换关走隐藏，和侧边栏的机器人图标、托盘菜单是同一个开关
 * 立绘形态、呼吸和缩放三项也读 settingsStore，按设备本地留存。呼吸动画那一行只管小窗，和演出卡里的那一行各管各的。缩放是五档里选一档，改了主进程立刻改窗口大小
 */
function MiniWindowCard() {
  const { t } = useTranslation();
  const miniOpen = useSettingsStore((s) => s.miniOpen);
  const setMiniOpen = useSettingsStore((s) => s.setMiniOpen);
  const miniSpriteCrop = useSettingsStore((s) => s.miniSpriteCrop);
  const setMiniSpriteCrop = useSettingsStore((s) => s.setMiniSpriteCrop);
  const miniBreathEnabled = useSettingsStore((s) => s.miniBreathEnabled);
  const setMiniBreathEnabled = useSettingsStore((s) => s.setMiniBreathEnabled);
  const miniHoverReveal = useSettingsStore((s) => s.miniHoverReveal);
  const setMiniHoverReveal = useSettingsStore((s) => s.setMiniHoverReveal);
  const miniAlwaysOnTop = useSettingsStore((s) => s.miniAlwaysOnTop);
  const setMiniAlwaysOnTop = useSettingsStore((s) => s.setMiniAlwaysOnTop);
  const miniScale = useSettingsStore((s) => s.miniScale);
  const setMiniScale = useSettingsStore((s) => s.setMiniScale);

  return (
    <Card
      title={t('config.miniWindow')}
      titleClassName="text-title-section font-semibold"
    >
      <div className="flex flex-col gap-4">
        <SwitchRow
          label={t('config.miniOpen')}
          tooltip={t('config.miniOpenDesc')}
          checked={miniOpen}
          onCheckedChange={setMiniOpen}
        />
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
        <SwitchRow
          label={t('config.breathAnimation')}
          tooltip={t('config.miniBreathDesc')}
          checked={miniBreathEnabled}
          onCheckedChange={setMiniBreathEnabled}
        />
        <SwitchRow
          label={t('config.miniHoverReveal')}
          tooltip={t('config.miniHoverRevealDesc')}
          checked={miniHoverReveal}
          onCheckedChange={setMiniHoverReveal}
        />
        <SwitchRow
          label={t('config.miniAlwaysOnTop')}
          tooltip={t('config.miniAlwaysOnTopDesc')}
          checked={miniAlwaysOnTop}
          onCheckedChange={setMiniAlwaysOnTop}
        />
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
          <SwitchRow
            label={t('config.breathAnimation')}
            tooltip={t('config.breathAnimationDesc')}
            checked={breathEnabled}
            onCheckedChange={setBreathEnabled}
          />
          {/* 思考气泡开关：关掉后生成期间头顶不再冒思考气泡，情绪气泡照出，运行中拨动立即生效 */}
          <SwitchRow
            label={t('config.thinkingBubble')}
            tooltip={t('config.thinkingBubbleDesc')}
            checked={thinkingBubbleEnabled}
            onCheckedChange={setThinkingBubbleEnabled}
          />
        </div>
      </Card>

      <MiniWindowCard />

      {/* 消息卡：思考过程入口开关，关掉只是不渲染入口，消息数据不动 */}
      <Card
        title={t('config.messages')}
        titleClassName="text-title-section font-semibold"
      >
        <div className="flex flex-col gap-4">
          <SwitchRow
            label={t('config.thoughtProcess')}
            tooltip={t('config.thoughtProcessDesc')}
            checked={thoughtProcessVisible}
            onCheckedChange={setThoughtProcessVisible}
          />
        </div>
      </Card>
    </div>
  );
};
