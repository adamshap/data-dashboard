import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import fomc_reaction_experiment as exp


class ReactionFeatures(unittest.TestCase):
    def component(self, text, topic):
        return exp.components([text])[exp.TOPICS.index(topic)]

    def test_consensus_local_to_each_clause(self):
        text = ('Almost all participants judged that further increases in the federal funds rate would likely '
                'be appropriate, while a few participants judged that rate cuts could become appropriate if activity faltered.')
        self.assertAlmostEqual(self.component(text, 'guidance'), .8)
        self.assertAlmostEqual(self.component('Several participants noted that progress on lowering inflation had stalled.', 'inflation'), .4)
        self.assertAlmostEqual(self.component('A couple of participants noted that progress on lowering inflation had stalled.', 'inflation'), .1)
        self.assertAlmostEqual(self.component('No participants noted that inflation remained elevated.', 'inflation'), 0)

    def test_economic_context(self):
        cases = [
            ('Most participants assessed that inflation risks were tilted to the upside.', 'inflation', .75),
            ('Many participants observed that financial conditions had tightened somewhat but, on balance, were not restraining aggregate demand.', 'financial', .6),
            ('Several participants raised their estimates of the neutral rate and judged that a higher policy rate would be needed.', 'neutral', .4),
            ('A few participants stated that the labor market could weaken.', 'labor', -.1),
            ('Some participants noted that the labor market was stable and close to maximum employment.', 'labor', 0),
            ('Most participants judged that inflation would not remain elevated.', 'inflation', 0),
            ('Several participants noted that inflation was below the target.', 'inflation', -.4),
        ]
        for text, topic, expected in cases:
            with self.subTest(topic=topic, text=text):
                self.assertAlmostEqual(self.component(text, topic), expected)

    def test_false_attribution_and_repetition(self):
        for text in ('The staff projected that inflation would remain elevated.',
                     'Market participants expected inflation to remain elevated.',
                     'Participants asked whether inflation would remain elevated?',
                     'Most participants noted that the staff forecast said inflation would remain elevated.'):
            self.assertTrue(np.all(exp.components([text]) == 0), text)
        q = 'Most participants assessed that inflation risks were tilted to the upside.'
        np.testing.assert_array_equal(exp.components([q]), exp.components([q]*10))

    def test_introductory_clause(self):
        q = ('With regard to the outlook for monetary policy beyond the current meeting, almost all participants '
             'judged that further increases in the target range for the federal funds rate would likely be appropriate.')
        self.assertAlmostEqual(self.component(q, 'guidance'), .9)

    def test_preserve_quotes_and_expand(self):
        q = ['Most participants judged that further increases in the federal funds rate would likely be appropriate.']
        implicit = 'Several participants noted that progress on lowering inflation had stalled.'
        selected = exp.select_full_text(' '.join(q+[implicit]), guidance_excerpts=q)
        self.assertEqual(selected, q+[implicit])
        self.assertEqual(exp.select_full_text(' '.join(q+[implicit]), guidance_excerpts=q, limit=5), selected)

    def test_market_join_rejects_duplicate_dates(self):
        with TemporaryDirectory() as tmp:
            csv_path = Path(tmp)/'events.csv'
            csv_path.write_text('release,rate_change\n2020-01-01,0.2\n2020-01-01,0.1\n')
            with self.assertRaisesRegex(ValueError, 'Duplicate'):
                exp.market_check([], csv_path, 'rate_change')

    def test_frozen_fit_baseline_matches_legacy(self):
        data = exp.ai.read(exp.ai.FILES['minutes'])
        labels = exp.ai.read(exp.ai.READERS)
        sample = exp.ai.training(data, labels)
        days = sorted(sample)
        train = [sample[d][0] for d in days[:-10]]
        y = np.array([sample[d][1] for d in days[:-10]])
        test = [sample[d][0] for d in days[-10:]]
        b, c, parts = exp.fit_predict(train, test, y, np.zeros((len(train), 5)), np.zeros((len(test), 5)))
        np.testing.assert_allclose(b, c, atol=1e-12)
        np.testing.assert_array_equal(parts, 0.)


if __name__ == '__main__':
    unittest.main()
