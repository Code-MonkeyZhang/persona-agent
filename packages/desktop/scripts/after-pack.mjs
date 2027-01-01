import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ARCH_MAP = { 1: 'x64', 3: 'arm64' };
/** electron-builder 的平台名到按架构命名的 server 与 cloudflared 文件名后缀 */
const PLATFORM_MAP = { darwin: 'darwin', linux: 'linux' };

export default async function afterPack(context) {
  const platformName = PLATFORM_MAP[context.electronPlatformName];
  if (!platformName) return;

  const archName = ARCH_MAP[context.arch];
  if (!archName) {
    console.warn(`[afterPack] Unknown arch: ${context.arch}, skipping`);
    return;
  }

  const projectRoot = resolve(import.meta.dirname, '..', '..', '..');
  const serverDist = join(projectRoot, 'packages', 'server', 'dist');
  const serverBin = join(projectRoot, 'packages', 'server', 'bin');
  /**
   * 包内放资源文件的 bin 目录。
   * - mac 上应用包在 appOutDir 里再深一层，Linux 上 appOutDir 本身就是解包后的程序目录
   */
  const resourcesBin =
    platformName === 'darwin'
      ? join(resolveAppBundle(context), 'Contents', 'Resources', 'bin')
      : join(context.appOutDir, 'resources', 'bin');

  mkdirSync(resourcesBin, { recursive: true });

  /**
   * 用当前架构的构建产物顶替 extraResources 先放进去的本机架构版本。
   * - 先复制到同目录的临时文件再改名覆盖，不直接往目标文件里写。CI 上 electron-builder 把 extraResources 放进包里的文件做成指向源文件的硬链接，原地写入会连带改掉源文件和另一个架构包里的同名文件，改名只换掉包里这一个目录项
   * - 找不到对应架构的文件时只提醒，由 CI 里按包检查二进制架构的那一步拦下
   */
  const replaceWithArch = (sourceDir, binaryName) => {
    const source = join(sourceDir, `${binaryName}-${platformName}-${archName}`);
    if (!existsSync(source)) {
      console.warn(`[afterPack] ${binaryName} binary not found: ${source}`);
      return;
    }
    const target = join(resourcesBin, binaryName);
    copyFileSync(source, `${target}.${archName}.tmp`);
    renameSync(`${target}.${archName}.tmp`, target);
    console.log(
      `[afterPack] Replaced ${binaryName} with ${platformName}-${archName}`
    );
  };

  replaceWithArch(serverDist, 'persona-agent-server');
  replaceWithArch(serverBin, 'cloudflared');
}

/** The appOutDir is the directory that holds the app bundle on macOS, so the app itself sits one level deeper. */
function resolveAppBundle(context) {
  const appBundle = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`
  );
  if (!existsSync(appBundle)) {
    throw new Error(`[afterPack] App bundle not found: ${appBundle}`);
  }
  return appBundle;
}
