"""The measure-centric song format (version 2) and the converter from the tick-based form.

The fundamental unit is the measure. Every measure has a `resolution`: how many cells
(time frames) a full measure is split into. Positions and lengths are counted in cells,
so a note at `at: 2, len: 1` in a measure of resolution 4 starts halfway through it and
lasts a quarter of it. Speed is `f`, the measure frequency in measures per second, set on
the measures where it changes and kept by the ones after; there are no beats per minute.

    {"version": 2, "id", "title", "composer", "tags", "source", "measures": [
      {"number": "1", "resolution": 4, "cells": 2?, "f": 0.5?, "rates": [{"at", "f"}]?,
       "time": [3, 4]?, "notes": [{"at", "len", "midi", "hand"?, "tied"?, "grace"?, "art"?, "level"?}],
       "levels": {"right": [4, 3], "left": [...]}?, "marks": [{"at", "kind", "text"}]?,
       "pedals": [{"at", "type"}]?, "repeat"?, "ending"?, "jump"?}]}

- `cells`: only on a measure shorter than a full one (a pickup, or a first ending that
  hands its end to the pickup); a full measure has `resolution` cells.
- `levels`: the editor's lines. Level i of a hand has its own resolution `levels[hand][i]`
  (0 or missing: the measure's), and a note with `level: i` counts `at`/`len` in it.
- Marks, pedals and rates may sit between cells (a fractional `at`).
- `time` is kept only to group the metronome's clicks into beats.

`python3 scripts/measure_format.py src/songs/*.json` converts tick-based song files in place.
"""
import json
import math
import sys
from functools import reduce

DEFAULT_QPM = 100


def _number(value):
    """Integers stay integers; anything between cells keeps four decimals."""
    return int(value) if float(value).is_integer() else round(value, 4)


def _rate(qpm, full, tpq):
    """Measures per second for quarter notes per minute, in a measure `full` ticks long."""
    return round(qpm * tpq / full / 60, 5)


def to_measure_song(song):
    """Convert a tick-based song (ticksPerQuarter, measure duration and resolution in ticks,
    tempos in qpm, tempo marks as bpm=N) to the measure-centric format."""
    if song.get('version') == 2:
        return song
    tpq = song['ticksPerQuarter']
    meter = (4, 4)
    qpm = DEFAULT_QPM
    last_f = None
    measures = []
    restore = False  # a stretched measure wrote its own time; the next one writes the meter back
    for measure in song['measures']:
        time_signature = measure.get('time')
        if time_signature:
            meter = tuple(time_signature)
        elif restore:
            time_signature = list(meter)
        restore = False
        duration = measure['duration']
        written = meter[0] * tpq * 4 // meter[1]
        full = max(duration, written)
        if full > written:
            # A measure longer than its time signature (a cadenza, a stretched MIDI bar) keeps its
            # beat length: more beats, possibly a fraction more (its last beat is cut short).
            time_signature = [_number(full * meter[0] / written), meter[1]]
            restore = True
        values = [measure['resolution'], full, duration] + [v for n in measure['notes'] for v in (n['start'], n['duration']) if v]
        unit = reduce(math.gcd, values)
        out = {'number': measure['number'], 'resolution': full // unit}
        if duration != full:
            out['cells'] = duration // unit
        # Several tempos at one moment: the last one holds.
        by_start = {}
        for tempo in measure.get('tempos', []):
            by_start[tempo['start']] = tempo
        tempos = sorted(by_start.values(), key=lambda t: t['start'])
        if tempos and tempos[0]['start'] == 0:
            qpm = tempos[0]['qpm']
        f = _rate(qpm, full, tpq)
        if f != last_f:
            out['f'] = f
            last_f = f
        rates = []
        for tempo in tempos:
            if tempo['start'] == 0:
                continue
            qpm = tempo['qpm']
            last_f = _rate(qpm, full, tpq)
            rates.append({'at': _number(tempo['start'] / unit), 'f': last_f})
        if rates:
            out['rates'] = rates
        if time_signature:
            out['time'] = list(time_signature)
        notes = []
        for note in measure['notes']:
            item = {'at': note['start'] // unit, 'len': note['duration'] // unit, 'midi': note['midi']}
            for key in ('hand', 'tied', 'grace', 'art'):
                if note.get(key):
                    item[key] = note[key]
            notes.append(item)
        out['notes'] = notes
        marks = [{'at': _number(m['start'] / unit), 'kind': m['kind'], 'text': m['text']}
                 for m in measure.get('marks', []) if m['kind'] not in ('tempo', 'time')]
        if marks:
            out['marks'] = marks
        if measure.get('pedals'):
            out['pedals'] = [{'at': _number(p['start'] / unit), 'type': p['type']} for p in measure['pedals']]
        for key in ('repeat', 'ending', 'jump'):
            if measure.get(key):
                out[key] = measure[key]
        measures.append(out)
    head = {key: song[key] for key in ('id', 'title', 'composer', 'tags', 'source') if key in song}
    return {'version': 2, **head, 'measures': measures}


def dumps(song):
    return json.dumps(song, ensure_ascii=False, separators=(',', ':')) + '\n'


if __name__ == '__main__':
    for path in sys.argv[1:]:
        if path.endswith('index.json'):
            continue
        with open(path, encoding='utf8') as file:
            song = json.load(file)
        if song.get('version') == 2:
            continue
        with open(path, 'w', encoding='utf8') as file:
            file.write(dumps(to_measure_song(song)))
        print(f'converted {path}')
