import React, { memo, useCallback } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Chip } from '../../components/Chip';
import {
  ASPECTS,
  centeredCrop,
  cropPixelSize,
  normalizeCrop,
} from '../../lib/crop';
import { useProjectStore, type AspectId } from '../../store/projectStore';
import { useCropLive } from './cropLive';
import { PanelHeader } from './PanelHeader';

export const CropPanel = memo(function CropPanelImpl() {
  const source = useProjectStore(s => s.source);
  const crop = useProjectStore(s => s.crop);
  const aspect = useProjectStore(s => s.cropAspect);
  const setCrop = useProjectStore(s => s.setCrop);
  const live = useCropLive();

  const choose = useCallback(
    (id: AspectId, ratio: number | null) => {
      if (!source) return;
      if (ratio == null) setCrop(crop, 'free');
      else
        setCrop(
          normalizeCrop(centeredCrop(ratio, source.width, source.height)),
          id,
        );
    },
    [source, crop, setCrop],
  );
  const reset = useCallback(() => setCrop(null, 'free'), [setCrop]);

  if (!source) return null;
  const stored = cropPixelSize(crop, source.width, source.height);
  const size = live.width > 0 ? live : stored;
  return (
    <>
      <PanelHeader
        title="Crop"
        value={`${size.width} × ${size.height} px`}
        onReset={reset}
        resetDisabled={crop == null && aspect === 'free'}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        {ASPECTS.map(a => (
          <Chip
            key={a.id}
            label={a.label}
            selected={aspect === a.id}
            onPress={() => choose(a.id, a.ratio)}
          />
        ))}
      </ScrollView>
    </>
  );
});

const styles = StyleSheet.create({ chips: { gap: 8 } });
