import React, { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AuditToast } from './AuditToast';
import { Button } from './v3/ui-app/components/Button';
import assets from './assets';

const { MIN_WINDOW_WIDTH, MAX_WINDOW_WIDTH, clampWindowWidth, windowSize } = require('./ui-protocol');
const WIDTH_STEP = 20;

type Props = {
  resizeWindow: (compact: boolean) => Promise<void>;
  resizeWidth?: (width: number) => Promise<void>;
};

export function WindowSizeControls({ resizeWindow, resizeWidth }: Props) {
  const [compact, setCompact] = useState(false);
  const [width, setWidth] = useState<number>(MAX_WINDOW_WIDTH);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef({ applied: MAX_WINDOW_WIDTH as number, desired: MAX_WINDOW_WIDTH as number,
    frame: 0, inFlight: false, preset: false, mounted: true }).current;
  const drag = useRef<{ id: number; x: number; width: number; grip: HTMLDivElement } | null>(null);

  function endDrag(event?: PointerEvent) {
    const current = drag.current;
    if (!current || (event && current.id !== event.pointerId)) return;
    drag.current = null;
    if (current.grip.hasPointerCapture?.(current.id)) current.grip.releasePointerCapture(current.id);
  }

  async function applySize(change: () => Promise<void>, nextWidth: number) {
    request.inFlight = true;
    setPending(true);
    setError(false);
    try {
      await change();
      request.applied = nextWidth;
      if (request.mounted) setWidth(nextWidth);
      return true;
    } catch {
      if (request.desired === nextWidth) request.desired = request.applied;
      if (request.mounted) setError(true);
      return false;
    } finally {
      request.inFlight = false;
      if (request.mounted) setPending(false);
    }
  }

  function scheduleWidth() {
    if (!resizeWidth || !request.mounted || request.frame || request.inFlight || request.desired === request.applied) return;
    request.frame = window.requestAnimationFrame(async () => {
      request.frame = 0;
      const nextWidth = request.desired;
      if (nextWidth === request.applied) return;
      await applySize(() => resizeWidth(nextWidth), nextWidth);
      scheduleWidth();
    });
  }

  function queueWidth(value: number) {
    request.desired = clampWindowWidth(value);
    scheduleWidth();
  }

  const move = useEffectEvent((event: PointerEvent) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    if (!event.buttons) { endDrag(event); return; }
    queueWidth(current.width + event.screenX - current.x);
  });

  useEffect(() => {
    const blur = () => endDrag();
    request.mounted = true;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('blur', blur);
    return () => {
      request.mounted = false;
      window.cancelAnimationFrame(request.frame);
      request.frame = 0;
      endDrag();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      window.removeEventListener('blur', blur);
    };
  }, [request]);

  async function toggleSize() {
    if (request.inFlight || drag.current) return;
    window.cancelAnimationFrame(request.frame);
    request.frame = 0;
    const nextCompact = !compact;
    const nextWidth = windowSize(nextCompact).width;
    request.preset = true;
    request.desired = nextWidth;
    if (await applySize(() => resizeWindow(nextCompact), nextWidth) && request.mounted) setCompact(nextCompact);
    request.preset = false;
  }

  return <div className="apollo-window-resize">
    <Button label={compact ? 'Вернуть обычный размер Apollo' : 'Уменьшить окно Apollo'}
      title={compact ? 'Вернуть 800 px' : 'Уменьшить до 600 px'} type="secondary" singleIcon
      icon={<span className="apollo-nav-icon" aria-hidden="true"
        style={{ maskImage: `url(${compact ? assets.expandWindow : assets.shrinkWindow})` }} />}
      disabled={pending} onPress={() => void toggleSize()} />
    {resizeWidth && <div className="apollo-window-width-grip" role="separator" tabIndex={0}
      title="Потяните за угол или используйте стрелки"
      aria-label="Ширина окна Apollo" aria-orientation="vertical" aria-controls="design-check-root"
      aria-valuemin={MIN_WINDOW_WIDTH} aria-valuemax={MAX_WINDOW_WIDTH} aria-valuenow={width}
      aria-valuetext={`${width} пикселей`}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || request.preset) return;
        endDrag();
        const grip = event.currentTarget;
        drag.current = { id: event.pointerId, x: event.screenX, width: request.desired, grip };
        try { grip.setPointerCapture(event.pointerId); } catch { /* Window listeners still work within the iframe. */ }
      }}
      onLostPointerCapture={event => endDrag(event.nativeEvent)}
      onKeyDown={event => {
        if (request.preset) return;
        const targets: Record<string, number> = { ArrowLeft: request.desired - WIDTH_STEP,
          ArrowRight: request.desired + WIDTH_STEP, Home: MIN_WINDOW_WIDTH, End: MAX_WINDOW_WIDTH };
        const target = targets[event.key];
        if (typeof target !== 'number') return;
        event.preventDefault();
        queueWidth(target);
      }} />}
    {error && <AuditToast message="Не удалось изменить размер окна Apollo." error />}
  </div>;
}
