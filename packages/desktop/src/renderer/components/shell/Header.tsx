/**
 * @fileoverview 聊天区顶部标题栏，显示当前会话标题，提供语音开关和陪伴面板切换。
 * 新对话入口在 SessionSidebar 的「会话」标题行。
 * 窗口拖拽和红绿灯归 TitleBar，运行态指示归 LiveStrip。
 */
import React, { useCallback, useEffect } from 'react';
import { VenetianMask, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSessionStore } from '../../stores/sessionStore';
import { useAgentStore } from '../../stores/agentStore';
import { useCompanionStore } from '../../stores/companionStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';

export const Header: React.FC = () => {
  const { t } = useTranslation();
  /** 只订阅标题与角色 id，会话与角色 store 的其余字段变化不重渲染本组件 */
  const sessionTitle = useSessionStore((s) => s.currentSession?.title);
  const currentAgentId = useAgentStore((s) => s.currentAgent?.id);
  const visible = useCompanionStore((s) => s.visible);
  const toggleCompanion = useCompanionStore((s) => s.toggleVisible);

  const voiceEnabled = useVoiceStore((s) => s.voiceEnabled);
  const voiceReady = useVoiceStore((s) => s.voiceReady);
  const speakStage = useVoiceStore((s) => s.speakStage);
  const toggleVoice = useVoiceStore((s) => s.toggleVoice);
  const voiceWarn = voiceEnabled && voiceReady === false;

  /**
   * 开关开着时随 Agent 变化静默补查能力，覆盖重启恢复与切换 Agent 两种场景。
   * 只定按钮初始视觉态，不弹提醒。
   */
  useEffect(() => {
    if (voiceEnabled) void useVoiceStore.getState().refreshCapability(false);
  }, [currentAgentId, voiceEnabled]);

  /**
   * 语音开关永远可点，点击由 voiceStore 现查能力并按缺口弹一次性引导
   */
  const handleVoiceToggle = useCallback(() => {
    void toggleVoice();
  }, [toggleVoice]);

  return (
    <header className="h-[65px] border-b border-border flex items-center justify-between bg-background">
      <div className="flex items-center gap-3 pl-4 min-w-0">
        <h1 className="font-semibold text-title-section text-foreground truncate">
          {sessionTitle || t('header.newChat')}
        </h1>
      </div>
      <div className="flex items-center gap-2 pr-4">
        {currentAgentId && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={handleVoiceToggle}
              className={cn(
                'relative rounded-xl transition-colors',
                voiceEnabled
                  ? voiceWarn
                    ? 'border-amber-400 bg-orange-50 text-amber-700 hover:bg-orange-50'
                    : 'border-primary/20 bg-primary/10 text-primary hover:bg-primary/15'
                  : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
              title={t('header.voice')}
            >
              {voiceEnabled ? (
                <Volume2 className="w-4 h-4 mr-1" />
              ) : (
                <VolumeX className="w-4 h-4 mr-1" />
              )}
              <span>{t('header.voice')}</span>
              <span
                className={cn(
                  'voice-eq',
                  speakStage === 'speaking' && 'voice-eq-open'
                )}
                aria-hidden
              >
                <i />
                <i />
                <i />
              </span>
              {voiceWarn && <span className="voice-badge">!</span>}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={toggleCompanion}
              className={cn(
                'rounded-xl transition-colors',
                visible
                  ? 'border-primary/20 bg-primary/10 text-primary hover:bg-primary/15'
                  : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
              title={
                visible ? t('header.hideCompanion') : t('header.showCompanion')
              }
            >
              <VenetianMask className="w-4 h-4 mr-1" />
              <span>{t('header.avatar')}</span>
            </Button>
          </>
        )}
      </div>
    </header>
  );
};
