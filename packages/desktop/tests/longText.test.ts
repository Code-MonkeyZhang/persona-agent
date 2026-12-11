// @vitest-environment jsdom
/**
 * @fileoverview 长文本粘贴收卡的测试：
 * 阈值两侧与列数口径、标题的取法、草稿卡的收删清与拼接、粘贴分流的几条去向、主窗口输入框从收卡到发送的接线
 */
import { createElement } from 'react';
import type { ClipboardEvent } from 'react';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  // i18n 的初始化模块会把它当插件装进 i18next，给一个空的第三方插件就够
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

// ModelSelector 经图标库拖进一份 JSON 数据，vitest 读不了，这里用不到它，换成空的
vi.mock('@/components/common/ModelSelector', () => ({
  ModelSelector: () => null,
}));

import { logger } from '@/lib/logger';
import { isLongTextPaste, longTextTitle } from '@/lib/longText';
import { useLongTextDrafts } from '@/hooks/useLongTextDrafts';
import { useChatPaste } from '@/hooks/useChatPaste';
import { InputBox } from '@/components/chat/InputBox';

const LOG_LINE = '[09:41:52] build step 1/12 started';

/** n 行日志拼成的一段文字，每行 34 个字符 */
function logLines(n: number): string {
  return Array.from({ length: n }, () => LOG_LINE).join('\n');
}

/** 卡片与弹窗的标题，是粘贴内容开头的截断。测试里 t 只回 key，兜底文字是 key，两段日志的开头相同所以标题也相同 */
const CARD_TITLE = longTextTitle(logLines(51), 'inputBox.pastedTextName');

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('isLongTextPaste', () => {
  it('空文本不过线', () => {
    expect(isLongTextPaste('')).toBe(false);
  });

  it('五十行不过线，五十一行过线', () => {
    expect(isLongTextPaste(logLines(50))).toBe(false);
    expect(isLongTextPaste(logLines(51))).toBe(true);
  });

  it('四千列不过线，四千零一列过线', () => {
    expect(isLongTextPaste('a'.repeat(4000))).toBe(false);
    expect(isLongTextPaste('a'.repeat(4001))).toBe(true);
  });

  it('宽字符记两列，四千列约合中文两千字', () => {
    expect(isLongTextPaste('中'.repeat(2000))).toBe(false);
    expect(isLongTextPaste('中'.repeat(2001))).toBe(true);
  });

  it('换行符不占列，五十行每行八十列刚好不过线', () => {
    const text = Array.from({ length: 50 }, () => 'a'.repeat(80)).join('\n');
    expect(isLongTextPaste(text)).toBe(false);
  });
});

describe('longTextTitle', () => {
  it('取开头六十个字符，换行与连续空白压成单个空格，截过的地方补省略号', () => {
    const text = `${'甲'.repeat(30)}\n\n   ${'乙'.repeat(30)}${'丙'.repeat(4000)}`;
    expect(longTextTitle(text, '兜底')).toBe(
      `${'甲'.repeat(30)} ${'乙'.repeat(25)}…`
    );
  });

  it('不超过六十个字符时只压空白，不补省略号', () => {
    expect(longTextTitle('  第一行\n\t第二行  ', '兜底')).toBe('第一行 第二行');
    expect(longTextTitle('a'.repeat(60), '兜底')).toBe('a'.repeat(60));
  });

  it('内容全是空白时用兜底文字', () => {
    expect(longTextTitle(' \n\t'.repeat(40), '兜底')).toBe('兜底');
  });

  it('开头第六十个字符落在 emoji 上时整个带上，不从代理对中间切断', () => {
    expect(longTextTitle(`${'a'.repeat(59)}😀b`, '兜底')).toBe(
      `${'a'.repeat(59)}😀…`
    );
  });
});

describe('useLongTextDrafts', () => {
  it('按先后收卡并记下字符数', async () => {
    const { result } = renderHook(() => useLongTextDrafts());
    await act(async () => {
      result.current.add('甲');
      result.current.add('乙');
    });
    expect(result.current.drafts.map((d) => d.text)).toEqual(['甲', '乙']);
    expect(logger.info).toHaveBeenCalledWith('Long text paste captured', {
      chars: 1,
    });
  });

  it('删卡不动别的卡，清空以后再收卡从空开始', async () => {
    const { result } = renderHook(() => useLongTextDrafts());
    await act(async () => {
      result.current.add('甲');
      result.current.add('乙');
    });
    await act(async () => {
      result.current.remove(result.current.drafts[0].id);
      result.current.add('丙');
    });
    expect(result.current.drafts.map((d) => d.text)).toEqual(['乙', '丙']);
    await act(async () => {
      result.current.clear();
      result.current.add('丁');
    });
    expect(result.current.drafts.map((d) => d.text)).toEqual(['丁']);
  });

  it('拼接时正文在前各卡在后，段与段之间空一行，空段省略', async () => {
    const { result } = renderHook(() => useLongTextDrafts());
    await act(async () => {
      result.current.add('甲');
      result.current.add('乙');
    });
    expect(result.current.mergeText('你好')).toBe('你好\n\n甲\n\n乙');
    expect(result.current.mergeText('')).toBe('甲\n\n乙');
  });
});

describe('useChatPaste', () => {
  /** 造一次粘贴，剪贴板里带这几个文件与这段文字，返回拦下默认粘贴的 spy 与两个出口 */
  function pasteWith(files: File[], text: string) {
    const onFiles = vi.fn();
    const onLongText = vi.fn();
    const { result } = renderHook(() => useChatPaste({ onFiles, onLongText }));
    const preventDefault = vi.fn();
    const event = {
      preventDefault,
      clipboardData: {
        items: files.map((file) => ({
          kind: 'file',
          getAsFile: () => file,
        })),
        getData: (type: string) => (type === 'text/plain' ? text : ''),
      },
    } as unknown as ClipboardEvent<HTMLTextAreaElement>;
    act(() => {
      result.current(event);
    });
    return { preventDefault, onFiles, onLongText };
  }

  it('只有文件时拦下默认粘贴，文件交给附件入口', () => {
    const file = new File(['内容'], '报告.pdf', { type: 'text/plain' });
    const { preventDefault, onFiles, onLongText } = pasteWith([file], '');
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(onLongText).not.toHaveBeenCalled();
  });

  it('文字和文件一起粘时不拦，文字也不收卡', () => {
    const file = new File(['内容'], '报告.pdf', { type: 'text/plain' });
    const { preventDefault, onFiles, onLongText } = pasteWith(
      [file],
      logLines(51)
    );
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(onLongText).not.toHaveBeenCalled();
  });

  it('过线的文字拦下默认粘贴并交去收卡', () => {
    const text = logLines(51);
    const { preventDefault, onFiles, onLongText } = pasteWith([], text);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onLongText).toHaveBeenCalledWith(text);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('没过线的文字和空的剪贴板都不拦，两边都不交', () => {
    const cases = [pasteWith([], '你好'), pasteWith([], '')];
    for (const { preventDefault, onFiles, onLongText } of cases) {
      expect(preventDefault).not.toHaveBeenCalled();
      expect(onFiles).not.toHaveBeenCalled();
      expect(onLongText).not.toHaveBeenCalled();
    }
  });
});

describe('InputBox 的长文本接线', () => {
  function inputBox(): HTMLTextAreaElement {
    return screen.getByRole('textbox') as HTMLTextAreaElement;
  }

  function sendButton(): HTMLButtonElement {
    return screen.getByTitle('inputBox.sendMessage') as HTMLButtonElement;
  }

  /** 在输入框里粘一段纯文字，返回事件，看它有没有被拦下 */
  function pasteText(text: string): { defaultPrevented: boolean } {
    const event = createEvent.paste(inputBox(), {
      clipboardData: { items: [], getData: () => text },
    });
    fireEvent(inputBox(), event);
    return event;
  }

  /** 渲染主窗口的输入框，返回接到发送的 mock */
  function renderInputBox() {
    const onSend = vi.fn();
    render(
      createElement(InputBox, {
        onSend,
        providers: [],
        currentModelId: 'm1',
        currentProviderId: undefined,
        workspacePath: undefined,
        onModelChange: () => undefined,
        onWorkspaceChange: () => undefined,
      })
    );
    return onSend;
  }

  async function clickSend(): Promise<void> {
    await act(async () => {
      fireEvent.click(sendButton());
    });
  }

  it('粘贴过线的文字收成一张卡，文字不进正文，发送键亮起', () => {
    renderInputBox();
    expect(sendButton().disabled).toBe(true);
    const event = pasteText(logLines(51));
    expect(event.defaultPrevented).toBe(true);
    expect(inputBox().value).toBe('');
    expect(screen.getByText(CARD_TITLE)).toBeTruthy();
    expect(sendButton().disabled).toBe(false);
  });

  it('没过线的文字不拦也不收卡', () => {
    renderInputBox();
    const event = pasteText(logLines(50));
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByText(CARD_TITLE)).toBeNull();
  });

  it('点卡片打开全文预览，关掉以后卡片还在', async () => {
    renderInputBox();
    pasteText(logLines(51));
    fireEvent.click(screen.getByText(CARD_TITLE));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(CARD_TITLE);
    expect(dialog.textContent).toContain(LOG_LINE);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByText(CARD_TITLE)).toBeTruthy();
  });

  it('删除卡片后卡片消失，发送键回到不可点', () => {
    renderInputBox();
    pasteText(logLines(51));
    const card = screen.getByText(CARD_TITLE).closest('.group')!;
    const deleteButton = card.querySelectorAll('button')[1]!;
    fireEvent.click(deleteButton);
    expect(screen.queryByText(CARD_TITLE)).toBeNull();
    expect(sendButton().disabled).toBe(true);
  });

  it('只有卡没有正文也能发，卡片内容作为正文发出去，发完卡清空', async () => {
    const onSend = renderInputBox();
    const text = logLines(51);
    pasteText(text);
    await clickSend();
    expect(onSend).toHaveBeenCalledWith(text, []);
    await waitFor(() => {
      expect(screen.queryByText(CARD_TITLE)).toBeNull();
    });
  });

  it('正文与几张卡一起发时正文在前，各卡按先后在后，段间空一行', async () => {
    const onSend = renderInputBox();
    const first = logLines(51);
    const second = logLines(60);
    fireEvent.change(inputBox(), { target: { value: '帮我看下这段日志' } });
    pasteText(first);
    pasteText(second);
    // 两段日志开头相同，两张卡的标题一样，不靠序号区分
    expect(screen.getAllByText(CARD_TITLE)).toHaveLength(2);
    await clickSend();
    expect(onSend).toHaveBeenCalledWith(
      `帮我看下这段日志\n\n${first}\n\n${second}`,
      []
    );
    expect(inputBox().value).toBe('');
  });
});
