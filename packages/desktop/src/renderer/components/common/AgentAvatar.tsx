/**
 * @file src/renderer/components/common/AgentAvatar.tsx
 * @description Agent 头像组件，展示自定义头像图片，不可用时显示 UserRound 图标占位符
 */

import React, { useState, useEffect } from 'react';
import { UserRound } from 'lucide-react';
import { cn } from '../../lib/utils';
import { getAvatarUrl, type AssetSource } from '../../lib/api';
import type { AgentConfig } from '../../types/agent';

const sizeMap = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  'md-plus': 'w-11 h-11',
  lg: 'w-16 h-16',
};

const iconSizeMap = {
  sm: 14,
  md: 18,
  'md-plus': 20,
  lg: 28,
};

/**
 * 头像组件只消费这三个字段，侧栏草稿与编辑器预览不必拼出完整 Agent。
 * id 是素材来源，字符串是角色编号，模板对象是引导里还没建的角色，现有调用方传的 AgentConfig 直接可赋值。
 */
export type AvatarAgent = Pick<AgentConfig, 'name' | 'avatarHash'> & {
  id: AssetSource;
};

/** 素材来源的稳定键，模板对象每次渲染都是新引用，effect 的依赖不能用对象本身 */
const sourceKey = (source: AssetSource): string =>
  typeof source === 'string' ? source : `template:${source.template}`;

interface AgentAvatarProps {
  agent: AvatarAgent;
  size?: 'sm' | 'md' | 'md-plus' | 'lg';
  className?: string;
  editingPreviewUrl?: string;
}

/**
 * Agent 头像组件，支持自定义头像图片加载和 UserRound 图标占位符
 *
 * 渲染优先级：
 * - editingPreviewUrl — 选了新图片时的即时预览，编辑器内与侧栏草稿期共用
 * - 服务器头像 URL，avatarHash 为空表示无头像文件，直接走占位图标不发请求
 */
export const AgentAvatar: React.FC<AgentAvatarProps> = ({
  agent,
  size = 'md',
  className,
  editingPreviewUrl,
}) => {
  const [hasError, setHasError] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const key = sourceKey(agent.id);

  useEffect(() => {
    setHasError(false);
    if (editingPreviewUrl) {
      setAvatarUrl(editingPreviewUrl);
    } else if (agent.avatarHash) {
      setAvatarUrl(getAvatarUrl(agent.id, agent.avatarHash));
    } else {
      setAvatarUrl(null);
    }
  }, [key, agent.avatarHash, editingPreviewUrl]);

  if (hasError || !avatarUrl) {
    return (
      <div
        className={cn(
          'rounded-full flex items-center justify-center bg-gray-100 text-gray-400',
          sizeMap[size],
          className
        )}
      >
        <UserRound size={iconSizeMap[size]} />
      </div>
    );
  }

  return (
    <img
      src={avatarUrl}
      alt={agent.name}
      className={cn('rounded-full object-cover', sizeMap[size], className)}
      onError={() => setHasError(true)}
    />
  );
};
