/**
 * @fileoverview 长文本粘贴的收卡判定与草稿模型
 * 阈值为双条件，真实换行超过五十行或折算列数超过四千列，任一命中即收成草稿卡片
 * 列数由 string-width 折算，东亚宽字符记两列其余记一列，换行符与零宽字符不占列，四千列约合中文两千字或英文四千字符
 * 判定是纯文本算术不碰 DOM，同一段文字在任何窗口宽度下结论一致
 * 卡片与预览弹窗的标题也从这里取，是内容开头的截断
 */

import stringWidth from 'string-width';

/** 触发收卡的真实行数阈值，行数为换行符切出的段数 */
const LINE_THRESHOLD = 50;

/** 触发收卡的折算列数阈值，单行巨型文本靠它拦截 */
const COLUMN_THRESHOLD = 4000;

/** 内容开头的六十个字符，正则带 u 标志按码点匹配，emoji 这类代理对不会被从中间切断 */
const TITLE_HEAD = /^[\s\S]{60}/u;

/** 粘贴的文字是否过线，过线应收成草稿卡片 */
export function isLongTextPaste(text: string): boolean {
  return (
    text.split('\n').length > LINE_THRESHOLD ||
    stringWidth(text) > COLUMN_THRESHOLD
  );
}

/**
 * 卡片与预览弹窗的标题，取内容开头的截断，连续的空白与换行压成单个空格，截过的地方补省略号
 * 内容全是空白时返回兜底文字。标题每次渲染都会重算，所以只匹配开头不遍历全文
 * @param text - 卡片里的全文
 * @param fallback - 内容全是空白时用的兜底文字
 * @returns 标题文字
 */
export function longTextTitle(text: string, fallback: string): string {
  const head = text.match(TITLE_HEAD)?.[0] ?? text;
  const title = head.replace(/\s+/g, ' ').trim();
  if (title === '') return fallback;
  return head === text ? title : `${title}…`;
}

/** 长文本草稿卡片，内容内联随草稿保存，不走附件上传链路也不占附件数量上限 */
export interface LongTextDraft {
  id: string;
  text: string;
}
