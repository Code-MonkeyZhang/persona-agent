/** @fileoverview 每秒跳动的当前时间，手机屏桌面时钟订阅。 */

import { useEffect, useState } from 'react';

export function useNow() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return now;
}
