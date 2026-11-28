import { renderProjector, simulateScreen } from './lib/render';
import type { BaseImage, Pt } from './lib/types';

interface RenderMsg {
  type: 'render';
  seq: number;
  baseRev: number;
  quadL: Pt[];
  quadR: Pt[];
  lw: number;
  lh: number;
  rw: number;
  rh: number;
  simW: number;
  simH: number;
}

interface TrialMsg {
  type: 'trial';
  seq: number;
  baseRev: number;
  quadL: Pt[];
  quadR: Pt[];
  side: 'L' | 'R';
  outW: number;
  outH: number;
}

interface SetBaseMsg {
  type: 'setBase';
  baseRev: number;
  base: BaseImage;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<RenderMsg | TrialMsg | SetBaseMsg>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

let base: BaseImage | null = null;
let baseRev = -1;

scope.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'setBase') {
      base = m.base;
      baseRev = m.baseRev;
      return;
    }
    if (m.type === 'render') {
      if (!base || m.baseRev !== baseRev) throw new Error('底图尚未同步到渲染线程');
      const { quadL, quadR, lw, lh, rw, rh, simW, simH } = m;
      const left = renderProjector({ base, quadL, quadR, outW: lw, outH: lh, side: 'left' });
      const right = renderProjector({ base, quadL, quadR, outW: rw, outH: rh, side: 'right' });
      const sim = simulateScreen(
        { data: left, width: lw, height: lh },
        { data: right, width: rw, height: rh },
        quadL,
        quadR,
        simW,
        simH,
      );
      scope.postMessage(
        { type: 'done', seq: m.seq, baseRev: m.baseRev, left, right, sim, lw, lh, rw, rh, simW, simH },
        [left.buffer, right.buffer, sim.buffer],
      );
      return;
    }
    if (m.type === 'trial') {
      if (!base || m.baseRev !== baseRev) throw new Error('底图尚未同步到渲染线程');
      const { quadL, quadR, side, outW, outH } = m;
      const data = renderProjector({
        base,
        quadL,
        quadR,
        outW,
        outH,
        side: side === 'L' ? 'left' : 'right',
      });
      scope.postMessage({ type: 'trialDone', seq: m.seq, baseRev: m.baseRev, side, data, outW, outH }, [
        data.buffer,
      ]);
    }
  } catch (err) {
    scope.postMessage({
      type: 'fail',
      seq: m.type === 'setBase' ? -1 : m.seq,
      baseRev: m.type === 'setBase' ? -1 : m.baseRev,
      side: m.type === 'trial' ? m.side : undefined,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
