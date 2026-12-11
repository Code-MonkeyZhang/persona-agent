/**
 * @fileoverview 服务端配置管理，负责 config.yaml 的读取、原子写入与默认内容生成。
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as yaml from 'yaml';

/** 压缩偏好，全局一份所有会话共用，两端设置页改的是同一份 */
export interface CompressionPrefs {
  /** 自动压缩总开关，关闭后超限报错原样显示，只剩手动通道 */
  autoCompress: boolean;
  /** 占用到达该百分比触发自动压缩，钳制 1 到 100 */
  threshold: number;
}

export interface AppConfig {
  enableLogging: boolean;
  /** 工具叙述注入开关，开启时给发往模型的工具 schema 注入 _title 与 _intent 必填栏位 */
  enableToolNarration: boolean;
  compression: CompressionPrefs;
}

const DEFAULT_CONFIG: AppConfig = {
  enableLogging: true,
  enableToolNarration: true,
  compression: { autoCompress: true, threshold: 100 },
};

/** 工具叙述注入的运行时开关，启动时从 config 装载，供 agent 层免参读取 */
let toolNarrationEnabled = DEFAULT_CONFIG.enableToolNarration;

export function setToolNarration(enabled: boolean): void {
  toolNarrationEnabled = enabled;
}

export function isToolNarrationEnabled(): boolean {
  return toolNarrationEnabled;
}

/** 首次创建时写入的默认配置 YAML */
export function getDefaultConfigYaml(): string {
  return yaml.stringify(DEFAULT_CONFIG);
}

/**
 * 读取配置文件。
 * 老配置缺 compression 节或节内缺键时回落默认值。
 * @param configPath - config.yaml 的路径
 * @returns 解析后的配置对象
 */
export function loadConfig(configPath: string): AppConfig {
  const content = fs.readFileSync(configPath, 'utf-8');
  const parsed = yaml.parse(content) as Partial<AppConfig>;
  return {
    enableLogging: parsed.enableLogging ?? DEFAULT_CONFIG.enableLogging,
    enableToolNarration:
      parsed.enableToolNarration ?? DEFAULT_CONFIG.enableToolNarration,
    compression: {
      autoCompress:
        parsed.compression?.autoCompress ??
        DEFAULT_CONFIG.compression.autoCompress,
      threshold:
        parsed.compression?.threshold ?? DEFAULT_CONFIG.compression.threshold,
    },
  };
}

/**
 * 用原子写入保存配置文件。
 * 先写临时文件，再改名到目标路径。
 * @param configPath - config.yaml 的路径
 * @param config - 要保存的配置对象
 */
export function saveConfig(configPath: string, config: AppConfig): void {
  const content = yaml.stringify(config);
  const tempPath = path.join(os.tmpdir(), `config-${Date.now()}.yaml.tmp`);
  fs.writeFileSync(tempPath, content, 'utf-8');
  fs.renameSync(tempPath, configPath);
}
