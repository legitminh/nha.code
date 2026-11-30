"""Measure-format converter tests: python3 -m unittest discover scripts"""
import unittest

from measure_format import to_measure_song


def song(*measures, tpq=2):
    return {'id': 's', 'title': 'S', 'composer': '', 'tags': [], 'ticksPerQuarter': tpq,
            'source': {'dataset': 'x', 'path': 'x'}, 'measures': list(measures)}


class MeasureFormat(unittest.TestCase):
    def test_cells_and_frequency(self):
        # 4/4 at 2 ticks per quarter: 8 ticks a measure, eighth-note resolution (1 tick) -> 8 cells.
        out = to_measure_song(song({'number': '1', 'duration': 8, 'resolution': 2, 'time': [4, 4],
                                    'tempos': [{'start': 0, 'qpm': 120}],
                                    'marks': [{'start': 0, 'kind': 'tempo', 'text': 'bpm=120'}, {'start': 1, 'kind': 'dynamic', 'text': 'p'}],
                                    'notes': [{'start': 2, 'duration': 4, 'midi': 60, 'hand': 'left'}]}))
        measure = out['measures'][0]
        self.assertEqual(out['version'], 2)
        self.assertNotIn('ticksPerQuarter', out)
        self.assertEqual(measure['resolution'], 4)  # gcd(2, 8, 4) = 2 ticks a cell
        self.assertNotIn('cells', measure)
        self.assertEqual(measure['f'], 0.5)  # 120 quarters a minute, 4 quarters a measure
        self.assertEqual(measure['notes'], [{'at': 1, 'len': 2, 'midi': 60, 'hand': 'left'}])
        # bpm text is gone (f shows instead); a mark between cells keeps a fractional position.
        self.assertEqual(measure['marks'], [{'at': 0.5, 'kind': 'dynamic', 'text': 'p'}])

    def test_pickup_meter_change_and_rates(self):
        out = to_measure_song(song(
            {'number': '0', 'duration': 2, 'resolution': 2, 'time': [3, 4], 'tempos': [{'start': 0, 'qpm': 90}], 'notes': []},
            {'number': '1', 'duration': 6, 'resolution': 2, 'notes': []},
            {'number': '2', 'duration': 8, 'resolution': 2, 'time': [4, 4], 'tempos': [{'start': 4, 'qpm': 60}], 'notes': []},
        ))
        pickup, full, longer = out['measures']
        self.assertEqual((pickup['resolution'], pickup['cells']), (3, 1))
        self.assertEqual(pickup['f'], 0.5)       # 90 qpm, three quarters
        self.assertNotIn('f', full)              # unchanged, kept from before
        self.assertEqual(longer['f'], 0.375)     # same 90 qpm, four quarters: f changes with the meter
        self.assertEqual(longer['rates'], [{'at': 2, 'f': 0.25}])

    def test_the_last_tempo_at_a_moment_holds_and_long_measures_keep_their_beat(self):
        out = to_measure_song(song(
            {'number': '1', 'duration': 10, 'resolution': 2, 'time': [2, 2],
             'tempos': [{'start': 0, 'qpm': 600}, {'start': 0, 'qpm': 60}], 'notes': []},
            {'number': '2', 'duration': 8, 'resolution': 2, 'notes': []},
        ))
        long, normal = out['measures']
        self.assertEqual(long['f'], 0.2)            # 60 qpm, five quarters
        self.assertEqual(long['time'], [2.5, 2])    # 2.5 half-note beats
        self.assertEqual(normal['time'], [2, 2])    # the meter comes back


if __name__ == '__main__':
    unittest.main()
