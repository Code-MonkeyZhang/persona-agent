/**
 * @file 启动引导五页共用的页面小件，页头、密钥输入行与双列容器
 * 启动引导五页的页面主体，外壳负责角色栏、页脚与页序
 * 开场与选角 → 模型和供应商 → MiniMax 语音服务 → 角色卡片 → 一切就绪
 * 每页都是页头贴顶、中段撑满、页脚贴底，中段的内容区按容器的宽度决定单列还是双列
 * 角色来自外壳按记录文件解析出的两个 LandingCharacter，角色存在时读它自己的，否则读模板档案
 * 两页的密钥、验证状态、备忘与试听状态都在外壳的 reducer 里，页面只读状态派发动作，验证本身由外壳接真实接口
 */

/** 容器宽度够时的双列，容器是外壳给右区的 inline-size 容器 */
import type { KeyStatus } from '../../lib/landing';
import { PasswordInput } from '../ui/PasswordInput';
import { Check, ExternalLink, Loader2, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export const TWO_COLS = '[@container(min-width:448px)]:grid-cols-2';

/** 页头：标题与一句说明，五页共用同一尺寸 */
export function PageHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="shrink-0">
      <h1 className="font-semibold text-title-page text-foreground">{title}</h1>
      <p className="mt-2 text-content text-muted-foreground">{sub}</p>
    </div>
  );
}

/**
 * 密钥输入、验证并保存与常驻一行的反馈位，模型与声音两页共用。通过后按钮换成已验证的绿标，没应答与密钥无效都走同一行红字
 * 传 docUrl 时取密钥的文档外链挂在小标题行的右端，模型页没有品牌行，靠它指路
 */
interface ApiKeyRowProps {
  providerName: string;
  apiKey: string;
  status: KeyStatus;
  onApiKeyChange: (value: string) => void;
  onVerify: () => void;
  /** 取密钥的官方文档地址，不传则小标题行没有外链 */
  docUrl?: string;
}

export function ApiKeyRow({
  providerName,
  apiKey,
  status,
  onApiKeyChange,
  onVerify,
  docUrl,
}: ApiKeyRowProps) {
  const { t } = useTranslation();
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[15px] font-bold text-foreground">
          {t('landing.apiKeyLabel')}
        </span>
        {docUrl && (
          <a
            href={docUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={t('provider.officialDocs')}
            className="inline-flex items-center gap-1 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t('provider.officialDocs')}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
      <div className="flex gap-2.5">
        <div className="min-w-0 flex-1">
          <PasswordInput
            className="h-11 w-full rounded-[10px] border-border px-3.5 text-body"
            placeholder={t('landing.apiKeyPlaceholder', { name: providerName })}
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
          />
        </div>
        {status === 'saved' ? (
          <span className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[10px] bg-[#EEF9F1] px-4 text-body font-semibold text-[#16A34A]">
            <Check className="h-4 w-4" strokeWidth={3} />
            {t('landing.verifiedBadge')}
          </span>
        ) : (
          <button
            type="button"
            className="h-11 shrink-0 rounded-[10px] border border-border px-5 text-body font-medium text-foreground transition-colors hover:border-primary/60 disabled:opacity-40"
            disabled={!apiKey.trim() || status === 'verifying'}
            onClick={onVerify}
          >
            {status === 'verifying' && (
              <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" />
            )}
            {status === 'verifying'
              ? t('landing.verifying')
              : t('landing.verifySave')}
          </button>
        )}
      </div>
      {/* 反馈位常驻一行，失败红字写原因 */}
      <div className="mt-2 min-h-[18px]">
        {(status === 'failed' || status === 'unreachable') && (
          <p className="flex items-center gap-1.5 text-[12.5px] text-destructive">
            <XCircle className="h-3.5 w-3.5" />
            {t('landing.verifyFailed')}
          </p>
        )}
      </div>
    </div>
  );
}
