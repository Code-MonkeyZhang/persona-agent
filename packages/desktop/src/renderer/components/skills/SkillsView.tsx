/**
 * @file src/renderer/components/skills/SkillsView.tsx
 * @description Agent 技能视图，顶部页头加左右双栏
 * 顶部是与记忆、任务、工具三页共用的页头，双栏从页头的分隔线下面开始
 * 左栏上下两组为已分配技能与技能库，加减号即时分配，右栏为选中技能的详情
 *
 * 商城入口已收口到左下角罗盘，本页不提供技能商城按钮
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { listSkills, type SkillInfo } from '../../lib/api';
import { useAgentStore } from '../../stores/agentStore';
import { logger } from '../../lib/logger';
import { getErrorMessage } from '../../lib/utils';
import { ListDetailShell } from '../common/ListDetailShell';
import { PageHeader } from '../common/PageHeader';
import { EmptyPane } from '../common/SidePanel';
import { useValidatedSelection } from '../../hooks/useValidatedSelection';
import { SkillListPanel } from './SkillListPanel';
import { SkillDetailPanel } from './SkillDetailPanel';

export const SkillsView: React.FC = () => {
  const { t } = useTranslation();
  const currentAgent = useAgentStore((s) => s.currentAgent);

  const [skills, setSkills] = useState<SkillInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setSkills(null);
    setError(null);
    listSkills()
      .then(setSkills)
      .catch((err) => {
        logger.error('Failed to load skills:', err);
        setError(getErrorMessage(err));
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * 选中技能失效时自动修正，回退到列表第一个技能。
   * 卸载技能、切换 Agent、首次进入由这一处逻辑覆盖。
   */
  const entries = skills ?? [];
  const [selection, setSelection] = useValidatedSelection<string>(
    (v) => entries.some((e) => e.name === v),
    () => entries[0]?.name ?? null
  );

  if (!currentAgent) return null;

  const selected = entries.find((e) => e.name === selection);

  return (
    <div className="flex h-full flex-col">
      {/* 固定页头：技能页没有页面级动作，右侧留空 */}
      <PageHeader icon={Sparkles} title={t('skills.pageTitle')} />
      {/* 双栏让出页头的高度，加载态与出错态也收在这块区域里 */}
      <div className="flex-1 min-h-0">
        <ListDetailShell
          isLoading={skills === null}
          error={error}
          onRetry={load}
          left={
            <SkillListPanel
              agentId={currentAgent.id}
              entries={entries}
              selection={selection}
              onSelect={(name) => {
                logger.info('[Skills] 选中技能', { name });
                setSelection(name);
              }}
            />
          }
          detail={selected ? <SkillDetailPanel skill={selected} /> : null}
          placeholder={<EmptyPane text={t('skills.noneSelected')} />}
        />
      </div>
    </div>
  );
};
