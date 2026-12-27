/** @fileoverview 虚线加号磁贴，点击触发图片选择并读成 dataURL 上抛 */

import React from 'react';
import { Plus } from 'lucide-react';
import { IMAGE_INPUT_ACCEPT } from '@persona/shared';
import { useImageFileInput } from '../../hooks/useImageFileInput';

interface ImageAddTileProps {
  width: number;
  height: number;
  onPick: (file: File, dataUrl: string) => void;
}

/**
 * 图片添加磁贴，尺寸由 width 和 height 指定。
 * 内部持有隐藏的文件 input，选择后由 hook 读取并上抛。
 * @param onPick - 拿到原始文件与其 dataURL 的回调
 */
export const ImageAddTile: React.FC<ImageAddTileProps> = ({
  width,
  height,
  onPick,
}) => {
  const { inputRef, handleChange } = useImageFileInput(onPick);

  return (
    <>
      <div
        className="flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-dashed border-border bg-muted transition-colors hover:border-muted-foreground"
        style={{ width, height }}
        onClick={() => inputRef.current?.click()}
      >
        <Plus className="h-5 w-5 text-muted-foreground" />
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_INPUT_ACCEPT}
        onChange={handleChange}
        className="hidden"
      />
    </>
  );
};
