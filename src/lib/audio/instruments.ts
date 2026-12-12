import { editorConfig, samplePitches } from '../../../editor.config';
import { SampledInstrument } from './sampled-instrument';
import type { InstrumentDefinition } from './types';

/**
 * The app's instruments (editor.config.ts) for the keyboard and the sheet, which play them
 * directly; the editor plays them through its engine.
 */
export const instruments: readonly InstrumentDefinition[] = editorConfig.instruments.map((bank) => ({
  id: bank.id,
  name: bank.name,
  create: () => new SampledInstrument(bank.id, bank.name,
    // Pitches between samples are shifted from the nearest.
    samplePitches(bank).map((midi) => ({ midi, url: `${import.meta.env.BASE_URL}audio/${bank.folder}/${midi}.mp3` })),
    { sustain: bank.sustain },
  ),
}));
