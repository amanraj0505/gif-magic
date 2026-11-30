import { useEffect, useRef, useState } from 'react';
import { GifMaker, isCancelled } from '../../native/gifMaker';
import type { ExportPlan } from './useExportPlan';

const DEBOUNCE_MS = 300;

/**
 * Live size estimate: debounced 300 ms; every request has a sequence number and only the newest
 * result is shown (natively, a newer GIF estimate also cancels the older one).
 */
export function useEstimate(
  plan: ExportPlan | null,
  enabled: boolean,
): { bytes: number | null; pending: boolean } {
  const [bytes, setBytes] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);
  const key = plan ? JSON.stringify([plan.format, plan.spec, plan.opts]) : '';

  useEffect(() => {
    if (!plan || !enabled) return;
    const mine = ++seq.current;
    setPending(true);
    const t = setTimeout(async () => {
      const t0 = Date.now();
      try {
        const b =
          plan.format === 'gif'
            ? await GifMaker.estimateGifSize(plan.spec, plan.opts)
            : await GifMaker.estimateMp4Size(plan.spec, plan.opts);
        if (mine !== seq.current) return;
        console.info(
          `[perf] estimate ${plan.format} ${Math.round(b / 1024)} KB in ${
            Date.now() - t0
          } ms`,
        );
        setBytes(b);
        setPending(false);
      } catch (e) {
        if (mine !== seq.current) return;
        if (!isCancelled(e)) setPending(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
    // the key captures everything the estimate depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return { bytes, pending };
}
