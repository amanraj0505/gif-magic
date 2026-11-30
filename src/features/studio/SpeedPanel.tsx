import React, { memo, useCallback, useEffect, useState } from 'react';
import { DetentSlider } from '../../components/DetentSlider';
import { formatSeconds } from '../../lib/format';
import { SPEED_DETENTS, useProjectStore } from '../../store/projectStore';
import { PanelHeader } from './PanelHeader';

const formatSpeed = (v: number) => `${v}×`;

export const SpeedPanel = memo(function SpeedPanelImpl() {
  const speed = useProjectStore(s => s.speed);
  const span = useProjectStore(s => s.trim.endMs - s.trim.startMs);
  const setSpeed = useProjectStore(s => s.setSpeed);
  const [live, setLive] = useState(speed);
  useEffect(() => setLive(speed), [speed]);
  const onChange = useCallback((v: number) => setSpeed(v), [setSpeed]);
  return (
    <>
      <PanelHeader
        title="Speed"
        value={`${formatSpeed(live)} · ${formatSeconds(span / live)}`}
        onReset={() => setSpeed(1)}
        resetDisabled={speed === 1}
      />
      <DetentSlider
        detents={SPEED_DETENTS}
        value={speed}
        onChange={onChange}
        onPreview={setLive}
        accessibilityLabel="Speed"
        formatValue={formatSpeed}
      />
    </>
  );
});
