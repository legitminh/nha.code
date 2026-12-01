import type { Song } from '../sheet/types.ts';
import { isMidi, readMidi } from './midi.ts';
import { isZip, musicxmlFromMxl, readMusicXml, scoreInfo } from './musicxml.ts';
import { toSong } from './score.ts';

/**
 * A MIDI, MusicXML or compressed MusicXML (.mxl) file as a song. The format comes from the
 * file's content, not its name (MIDI starts with MThd, .mxl is a zip, MusicXML is XML).
 * MusicXML's own title is used when it has one; otherwise `name` (the file name without its
 * extension).
 */
export async function importScore(data: Uint8Array, name: string): Promise<Song> {
  const fallback = name.replace(/\.[^.]+$/, '') || 'imported';
  if (isMidi(data)) return toSong(readMidi(data), fallback);
  let xml: string;
  if (isZip(data)) xml = await musicxmlFromMxl(data);
  else {
    xml = new TextDecoder().decode(data);
    if (!xml.trimStart().startsWith('<')) throw new Error('not a MIDI, MusicXML or song file');
  }
  const { title, composer } = scoreInfo(xml);
  return toSong(readMusicXml(xml), title || fallback, composer);
}
