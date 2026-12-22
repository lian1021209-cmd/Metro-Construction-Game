import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SimSpeed } from '../types/metro';
import { getTimePeriodInfo } from '../utils/trainSimulation';

const INITIAL_SIM_MINUTES = 7 * 60 + 20; // 第 1 日 07:20（早高峰前夕）

export function useSimClock(peakTideFlow = true) {
  const [simSpeed, setSimSpeed] = useState<SimSpeed>(1);
  const totalSimMinutesRef = useRef<number>(INITIAL_SIM_MINUTES);
  const simMinutesRef = useRef<number>(INITIAL_SIM_MINUTES);
  const [displayTotalMinute, setDisplayTotalMinute] =
    useState<number>(INITIAL_SIM_MINUTES);

  useEffect(() => {
    if (simSpeed === 0) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      // 1x = 每秒推进 1 模拟分钟；2x / 4x 按倍率推进
      const nextTotal = totalSimMinutesRef.current + dtSec * simSpeed;
      totalSimMinutesRef.current = nextTotal;
      simMinutesRef.current = nextTotal % 1440;

      const floored = Math.floor(nextTotal);
      setDisplayTotalMinute((prev) => (prev === floored ? prev : floored));

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [simSpeed]);

  const resetClock = useCallback(() => {
    totalSimMinutesRef.current = INITIAL_SIM_MINUTES;
    simMinutesRef.current = INITIAL_SIM_MINUTES;
    setDisplayTotalMinute(INITIAL_SIM_MINUTES);
  }, []);

  const skipNightMaintenance = useCallback(() => {
    const curTotal = totalSimMinutesRef.current;
    const mod = ((curTotal % 1440) + 1440) % 1440;
    const targetMorningMin = 5 * 60 + 30; // 05:30 首班車發車
    let delta = 0;
    if (mod >= 1410) {
      delta = 1440 - mod + targetMorningMin;
    } else if (mod < targetMorningMin) {
      delta = targetMorningMin - mod;
    } else {
      return;
    }
    const nextTotal = Math.floor(curTotal + delta);
    totalSimMinutesRef.current = nextTotal;
    simMinutesRef.current = nextTotal % 1440;
    setDisplayTotalMinute(nextTotal);
  }, []);

  const advanceMinutes = useCallback((deltaMinutes: number) => {
    if (!Number.isFinite(deltaMinutes) || deltaMinutes === 0) return;
    const nextTotal = Math.max(0, Math.floor(totalSimMinutesRef.current + deltaMinutes));
    totalSimMinutesRef.current = nextTotal;
    simMinutesRef.current = nextTotal % 1440;
    setDisplayTotalMinute(nextTotal);
  }, []);

  const jumpToMinuteOfDay = useCallback((targetMinuteOfDay: number) => {
    const clampedTarget = ((Math.floor(targetMinuteOfDay) % 1440) + 1440) % 1440;
    const curTotal = totalSimMinutesRef.current;
    const curMod = ((curTotal % 1440) + 1440) % 1440;
    let delta = clampedTarget - curMod;
    if (delta <= 0) delta += 1440;
    const nextTotal = Math.floor(curTotal + delta);
    totalSimMinutesRef.current = nextTotal;
    simMinutesRef.current = nextTotal % 1440;
    setDisplayTotalMinute(nextTotal);
  }, []);

  const displayMinute = displayTotalMinute % 1440;
  const simDay = Math.floor(displayTotalMinute / 1440) + 1;

  const timePeriod = useMemo(
    () => getTimePeriodInfo(displayMinute, peakTideFlow),
    [displayMinute, peakTideFlow]
  );

  return {
    simSpeed,
    setSimSpeed,
    simMinutesRef,
    displayTotalMinute,
    displayMinute,
    simDay,
    timePeriod,
    resetClock,
    skipNightMaintenance,
    advanceMinutes,
    jumpToMinuteOfDay,
  };
}
