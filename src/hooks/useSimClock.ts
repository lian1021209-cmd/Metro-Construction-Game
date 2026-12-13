import { useEffect, useMemo, useRef, useState } from 'react';
import type { SimSpeed } from '../types/metro';
import { getTimePeriodInfo } from '../utils/trainSimulation';

const INITIAL_SIM_MINUTES = 7 * 60 + 20; // 07:20（早高峰前夕）

export function useSimClock() {
  const [simSpeed, setSimSpeed] = useState<SimSpeed>(1);
  const simMinutesRef = useRef<number>(INITIAL_SIM_MINUTES);
  const [displayMinute, setDisplayMinute] = useState<number>(INITIAL_SIM_MINUTES);

  useEffect(() => {
    if (simSpeed === 0) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      // 1x = 每秒推进 1 模拟分钟；2x / 4x 按倍率推进
      const next = (simMinutesRef.current + dtSec * simSpeed) % 1440;
      simMinutesRef.current = next;

      const floored = Math.floor(next);
      setDisplayMinute((prev) => (prev === floored ? prev : floored));

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [simSpeed]);

  const timePeriod = useMemo(
    () => getTimePeriodInfo(displayMinute),
    [displayMinute]
  );

  return {
    simSpeed,
    setSimSpeed,
    simMinutesRef,
    displayMinute,
    timePeriod,
  };
}
