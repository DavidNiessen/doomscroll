import { useSuspenseQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import { Slider } from '@/components/ui/Slider';
import type { AudioFocus } from '@/lib/bindings/AudioFocus';
import type { PlaybackSettings } from '@/lib/bindings/PlaybackSettings';
import type { VideoQuality } from '@/lib/bindings/VideoQuality';
import { settingsQuery } from '@/lib/queries';
import { usePlayer } from '@/stores/player';

import { NumberField, SettingsGroup, SwitchField } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const QUALITIES: readonly VideoQuality[] = ['auto', 'dataSaver', 'high'];
const FOCUS: readonly AudioFocus[] = ['hover', 'click'];

export function PlaybackSection() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const playback = settings.playback;
  const qualityId = useId();
  const setPlayback = (patch: Partial<PlaybackSettings>) => {
    update((current) => ({ ...current, playback: { ...current.playback, ...patch } }));
  };

  return (
    <>
      <SettingsGroup>
        <SwitchField
          label={t('settings.autoplay')}
          hint={t('settings.autoplayHint')}
          checked={playback.autoplay}
          onCheckedChange={(autoplay) => {
            setPlayback({ autoplay });
          }}
        />
        <SwitchField
          label={t('settings.autoAdvance')}
          hint={t('settings.autoAdvanceHint')}
          checked={playback.autoAdvance}
          onCheckedChange={(autoAdvance) => {
            setPlayback({ autoAdvance });
          }}
        />
        {!playback.autoAdvance && (
          <SwitchField
            label={t('settings.loop')}
            hint={t('settings.loopHint')}
            checked={playback.loopVideos}
            onCheckedChange={(loopVideos) => {
              setPlayback({ loopVideos });
            }}
          />
        )}
        <NumberField
          label={t('settings.defaultRate')}
          hint={t('settings.defaultRateHint')}
          value={playback.defaultRate}
          choices={RATES}
          format={(rate) => `${String(rate)}×`}
          onChange={(rate) => {
            setPlayback({ defaultRate: rate ?? 1 });
          }}
        />
      </SettingsGroup>
      <SettingsGroup title={t('settings.sound')}>
        <SwitchField
          label={t('settings.startMuted')}
          hint={t('settings.startMutedHint')}
          checked={playback.startMuted}
          onCheckedChange={(startMuted) => {
            setPlayback({ startMuted });
          }}
        />
        <VolumeField
          // Restart from the saved value whenever it changes elsewhere.
          key={playback.volume}
          volume={playback.volume}
          onCommit={(volume) => {
            setPlayback({ volume });
          }}
        />
        <Field label={t('settings.audioFocus')} hint={t('settings.audioFocusHint')}>
          <Segmented
            label={t('settings.audioFocus')}
            value={playback.audioFocus}
            options={FOCUS.map((focus) => ({
              value: focus,
              label: t(`settings.audioFocusOptions.${focus}`),
            }))}
            onChange={(audioFocus) => {
              setPlayback({ audioFocus });
            }}
          />
        </Field>
      </SettingsGroup>
      <SettingsGroup title={t('settings.qualityTitle')}>
        <Field label={t('settings.quality')} hint={t('settings.qualityHint')} htmlFor={qualityId}>
          <Select
            id={qualityId}
            className="w-44"
            value={playback.quality}
            options={QUALITIES.map((quality) => ({
              value: quality,
              label: t(`settings.qualities.${quality}`),
            }))}
            onChange={(quality) => {
              setPlayback({ quality });
            }}
          />
        </Field>
      </SettingsGroup>
    </>
  );
}

/** Follows the slider while dragging and saves when it is let go. */
function VolumeField({ volume, onCommit }: { volume: number; onCommit: (volume: number) => void }) {
  const { t } = useTranslation();
  const setVolume = usePlayer((state) => state.setVolume);
  const [value, setValue] = useState(volume);
  return (
    <Field label={t('settings.volume')} hint={t('settings.volumeHint')}>
      <div className="flex w-44 items-center gap-3">
        <Slider
          label={t('settings.volume')}
          value={value}
          min={0}
          max={1}
          step={0.05}
          onValueChange={(next) => {
            setValue(next);
            setVolume(next);
          }}
          onValueCommit={onCommit}
        />
        <span className="text-fg-muted w-9 shrink-0 text-end text-xs tabular-nums">
          {Math.round(value * 100)}%
        </span>
      </div>
    </Field>
  );
}
