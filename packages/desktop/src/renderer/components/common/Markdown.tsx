/**
 * @fileoverview Markdown 渲染组件，基于 react-markdown 封装自定义渲染器，内含私有的 CodeBlock 与 PlainCodeBlock 两个子组件，按 variant 选
 */

import { useMemo, useState, useEffect, type ReactNode } from 'react';
import { Check, Copy, ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { cn } from '../../lib/utils';
import { CopyButton, MINI_COPIED_DURATION_MS } from '../ui/CopyButton';

/** 代码块超过该行数时默认折叠 */
const COLLAPSE_THRESHOLD = 7;

/**
 * 高亮的转换函数只在模块加载时创建一次，整个应用共用一份语法注册表
 * rehype-highlight 在挂载时创建 lowlight 实例并注册 common 的全部语法
 * react-markdown 每次渲染都重建处理管线，直接把插件放进 rehypePlugins 会让每次渲染重复注册
 * 所以先取好转换函数，挂载函数每次都交回同一个
 */
const highlightTransform = rehypeHighlight();
const sharedHighlight = () => highlightTransform;

/** 插件数组放模块级，引用稳定 */
const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [sharedHighlight];

function getLangName(lang: string): string {
  if (!lang) return 'code';
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript JSX',
    js: 'JavaScript',
    jsx: 'JavaScript JSX',
    py: 'Python',
    rs: 'Rust',
    sh: 'Shell',
    yml: 'YAML',
    md: 'Markdown',
  };
  return (
    map[lang.toLowerCase()] || lang.charAt(0).toUpperCase() + lang.slice(1)
  );
}

interface CodeBlockProps {
  lang: string;
  code: string;
  highlightElement: ReactNode;
}

/** 代码块展示组件，折叠时显示渐变遮罩和展开全部 N 行按钮。 */
function CodeBlock({ lang, code, highlightElement }: CodeBlockProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const lineCount = code.split('\n').filter((l) => l.trim() !== '').length;
  const canCollapse = lineCount > COLLAPSE_THRESHOLD;
  const langName = getLangName(lang);

  useEffect(() => {
    if (canCollapse) {
      setCollapsed(true);
    }
  }, [canCollapse]);

  return (
    <div className="code-block-wrapper my-2">
      <div className="code-block-header">
        <div className="code-block-lang">
          <span className="code-block-lang-name">{langName}</span>
        </div>
        <div className="code-block-actions">
          {canCollapse && (
            <button
              onClick={() => setCollapsed(!collapsed)}
              className="code-block-action-btn"
              title={
                collapsed ? t('codeBlock.expand') : t('codeBlock.collapse')
              }
            >
              {collapsed ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
              <span>
                {collapsed ? t('codeBlock.expand') : t('codeBlock.collapse')}
              </span>
            </button>
          )}
          <CopyButton
            text={code}
            className="code-block-action-btn"
            title={t('codeBlock.copy')}
          >
            {(copied) => (
              <>
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-green-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copied ? t('codeBlock.copied') : t('codeBlock.copy')}
                </span>
              </>
            )}
          </CopyButton>
        </div>
      </div>
      <div
        className={cn('code-block-body', collapsed && 'code-block-collapsed')}
      >
        {highlightElement}
      </div>
      {collapsed && (
        <button
          onClick={() => setCollapsed(false)}
          className="code-block-expand-overlay"
        >
          <ChevronDown className="w-4 h-4" />
          <span>{t('codeBlock.expandAllLines', { count: lineCount })}</span>
        </button>
      )}
    </div>
  );
}

/** 紧凑代码块只要代码和上好色的元素，语言名用不上 */
interface PlainCodeBlockProps {
  code: string;
  highlightElement: ReactNode;
}

/**
 * 紧凑代码块，小窗气泡里用，照 cindy 的做法
 * 不折叠，有几行都显示出来，长行自动折到下一行不出现横向滚动条
 * 上面没有语言名那一栏也没有行号，只有一个鼠标挪上去才出来的复制图标，点了变对勾停 1500 毫秒
 */
function PlainCodeBlock({ code, highlightElement }: PlainCodeBlockProps) {
  const { t } = useTranslation();
  return (
    <div className="code-block-wrapper code-block-plain">
      <CopyButton
        text={code}
        copiedDuration={MINI_COPIED_DURATION_MS}
        className="code-block-copy"
        title={t('codeBlock.copy')}
        aria-label={t('codeBlock.copy')}
      />
      <pre>{highlightElement}</pre>
    </div>
  );
}

/**
 * 从 React 元素树中递归提取纯文本内容，用于代码块的复制功能
 */
function getTextContent(children: ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(getTextContent).join('');
  if (children && typeof children === 'object' && 'props' in children) {
    return getTextContent(
      (children as { props: { children?: ReactNode } }).props.children
    );
  }
  return '';
}

interface MarkdownProps {
  content: string;
  className?: string;
  /** default 用在主窗口，mini 用在小窗气泡 */
  variant?: 'default' | 'mini';
}

/**
 * Markdown 渲染组件，自动识别围栏代码块并交给 CodeBlock 或 PlainCodeBlock 渲染，
 * 内联代码使用 .inline-code 样式，链接强制新窗口打开，表格外层加横向滚动容器
 */
export function Markdown({
  content,
  className,
  variant = 'default',
}: MarkdownProps) {
  const components = useMemo(
    () => ({
      code({
        className: codeClassName,
        children,
        ...props
      }: React.HTMLAttributes<HTMLElement> & { children?: ReactNode }) {
        const match = /language-(\w+)/.exec(codeClassName || '');
        const isInline = !match;

        if (isInline) {
          return (
            <code className="inline-code" {...props}>
              {children}
            </code>
          );
        }

        const lang = match[1];
        const rawCode = getTextContent(children).replace(/\n$/, '');
        const codeElement = (
          <code className={codeClassName} {...props}>
            {children}
          </code>
        );

        // 语言名只留给 rehype-highlight 上色，紧凑变体不显示它
        return variant === 'mini' ? (
          <PlainCodeBlock code={rawCode} highlightElement={codeElement} />
        ) : (
          <CodeBlock
            lang={lang}
            code={rawCode}
            highlightElement={codeElement}
          />
        );
      },
      a({
        href,
        children,
        ...props
      }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
        return (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:text-blue-800 underline underline-offset-2"
            {...props}
          >
            {children}
          </a>
        );
      },
      table({ children, ...props }: React.HTMLAttributes<HTMLTableElement>) {
        return (
          <div className="table-wrapper">
            <table {...props}>{children}</table>
          </div>
        );
      },
    }),
    [variant]
  );

  return (
    <div className={cn('msg-content break-words', className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={components as never}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
