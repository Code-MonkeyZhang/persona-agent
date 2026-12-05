/**
 * @file 呼吸层包着双图层，陪伴舞台与引导角色栏共用
 * 中层呼吸缩放原点顶部中心，四秒一循环，关闭后立绘完全静止，开关不传时跟聊天设置里的呼吸走，小窗传自己的
 * 内层换脸是双图层叠放交叉淡化 300ms linear，着色层靠类名切换，空地址的层不挂 img
 * 立绘 img 的尺寸与贴底由样式表的 perf-pose img 规则决定，这里只叠层
 */
import { cn } from '../../lib/utils';
import { useSettingsStore } from '../../stores/settingsStore';
import type {
  PerformanceState,
  PoseLayer,
} from '../../stores/performanceEngine';

/** 两个图层按固定顺序叠放 */
const POSE_LAYERS: readonly PoseLayer[] = ['a', 'b'];

interface PoseLayersProps {
  layers: PerformanceState['layers'];
  active: PoseLayer;
  instant: boolean;
  /** 立绘 img 加载失败时由渲染层回调给引擎 */
  onFaceLost: (layer: PoseLayer) => void;
  /** 呼吸开关，传了就用传的，没传用聊天设置里的呼吸动画 */
  breathEnabled?: boolean;
}

export function PoseLayers({
  layers,
  active,
  instant,
  onFaceLost,
  breathEnabled,
}: PoseLayersProps) {
  const settingBreathEnabled = useSettingsStore((s) => s.breathEnabled);
  const breathe = breathEnabled ?? settingBreathEnabled;

  return (
    <div
      className={cn(
        'perf-breath absolute inset-0',
        breathe && 'perf-breath-on'
      )}
    >
      {POSE_LAYERS.map((layer) => (
        <div
          key={layer}
          className={cn(
            'perf-pose absolute inset-0',
            active === layer && 'perf-pose-on',
            instant && 'perf-pose-instant'
          )}
        >
          {layers[layer] && (
            <img src={layers[layer]} alt="" onError={() => onFaceLost(layer)} />
          )}
        </div>
      ))}
    </div>
  );
}
