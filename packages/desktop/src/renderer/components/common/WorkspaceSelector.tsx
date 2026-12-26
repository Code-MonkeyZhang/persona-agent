/** @fileoverview 工作空间目录选择器，支持通过系统对话框选取或清除路径 */

import React from 'react';
import { FolderOpen, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { logger } from '../../lib/logger';
import { Button } from '../ui/Button';

interface WorkspaceSelectorProps {
  value?: string;
  onChange: (path: string | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
}

/**
 * 从完整路径中提取最后一级目录名
 * @param path 文件系统路径
 * @returns 目录名，路径为空时返回空字符串
 */
function getFolderName(path: string | undefined): string {
  if (!path) return '';
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || path;
}

export const WorkspaceSelector: React.FC<WorkspaceSelectorProps> = ({
  value,
  onChange,
  placeholder,
  disabled = false,
  compact = false,
}) => {
  const { t } = useTranslation();
  const resolvedPlaceholder = placeholder || t('workspace.selectWorkspace');
  const handleSelectFolder = async () => {
    if (disabled) return;

    try {
      const result = await window.api?.selectFolder?.({
        title: t('workspace.selectWorkspace'),
        defaultPath: value,
      });

      if (result) {
        onChange(result);
      }
    } catch (error) {
      logger.error('Failed to select folder:', error);
    }
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(undefined);
  };

  if (compact) {
    return (
      <Button
        onClick={handleSelectFolder}
        disabled={disabled}
        title={value || resolvedPlaceholder}
        variant="ghost"
        size="sm"
        className="max-w-[140px] gap-1 rounded-lg px-2 text-caption text-muted-foreground/70 duration-150 hover:bg-muted/50 hover:text-muted-foreground disabled:pointer-events-auto disabled:cursor-not-allowed"
      >
        <FolderOpen className="h-4 w-4 shrink-0 text-blue-500" />
        <span className="truncate">
          {value ? getFolderName(value) : resolvedPlaceholder}
        </span>
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div
        onClick={handleSelectFolder}
        className={`flex flex-1 cursor-pointer items-center gap-2 rounded-md border border-gray-200 px-3 py-2 transition-colors hover:bg-gray-50 ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        <FolderOpen className="h-4 w-4 flex-shrink-0 text-gray-400" />
        {value ? (
          <span className="truncate text-content text-gray-900" title={value}>
            {getFolderName(value)}
          </span>
        ) : (
          <span className="text-content text-gray-400">
            {resolvedPlaceholder}
          </span>
        )}
      </div>
      {value && !disabled && (
        <button
          onClick={handleClear}
          className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
          title={t('workspace.clearWorkspace')}
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
};
