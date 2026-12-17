from copy import deepcopy
from datetime import datetime, timezone
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import spending as sp


class SpendingTests(unittest.TestCase):
    def test_signed_bea_flows_and_data_center_history(self):
        dates=pd.period_range('2020Q1','2023Q4',freq='Q').asfreq('M','end')
        def table(raw,sheet,codes,**kwargs):
            if sheet=='T10102-Q':
                values={'A191RL':2.3,'DPCERY':2.0,'A006RY':0.5,'A822RY':0.2,'A019RY':-0.4}
                return {code:pd.Series(values[code],index=dates) for code in codes},'2024-01-25'
            return {code:pd.Series(np.arange(len(dates))+100000.,index=dates) if code not in {'A019RX','A014RX'} else pd.Series(np.linspace(-20000,10000,len(dates)),index=dates) for code in codes},'2024-01-25'
        with patch.object(sp,'bea_table',side_effect=table):
            items={s['id']:s for s in sp.parse_gdp(b'fixture')}
            centers=sp.parse_data_centers(b'fixture')[0]
        for key,_,_,_ in sp.FLOW_SPECS:
            item=items[key]
            self.assertEqual(item['measure_type'],'real_flow')
            self.assertEqual(item['_rates']['reported'].iloc[0],-20)
            self.assertEqual(item['_rates']['reported'].iloc[-1],10)
            for rate in ('monthly','annualized','three','six','year'):
                self.assertTrue(item['_rates'][rate].isna().all())
        net_exports=items['gdp_contrib_net_exports']
        self.assertEqual(net_exports['_rates']['reported'].iloc[-1],-0.4)
        self.assertEqual(net_exports['unit'],'pp')
        self.assertEqual(net_exports['frequency'],'Quarterly')
        self.assertTrue(net_exports['dashboard_only'])
        self.assertTrue(centers['benchmark_unavailable'])
        self.assertEqual(str(centers['_levels'].index[0]),'2020-03')
        self.assertEqual(centers['code'],'LB001282')

    def test_advance_gdp_can_publish_with_the_previous_quarter_gdi(self):
        dates=pd.period_range("2023Q1","2026Q4",freq="Q")
        frame=pd.DataFrame(None,index=range(9),columns=range(len(dates)+3),dtype=object)
        frame.iloc[4,0]="Data published January 28, 2027"
        frame.iloc[7,3:]=list(map(str,dates))
        frame.iloc[8,2]="A261RX"
        frame.iloc[8,3:]=[*range(100,100+len(dates)-1),None]
        with patch.object(pd,"read_excel",return_value=frame):
            with self.assertRaisesRegex(ValueError,"Missing recent BEA"):
                sp.bea_table(b"fixture","T10706-Q",["A261RX"])
            table, stamp=sp.bea_table(b"fixture","T10706-Q",["A261RX"],allow_pending_last=True)
        self.assertEqual(str(table["A261RX"].index[-1]),"2026-09")
        self.assertEqual(stamp,"2027-01-28")
        items=[dict(id="real_gdp",source="BEA · Real GDP",source_period="2026 Q4",source_release_date=stamp),
               dict(id="real_gdi",source="BEA · Real GDP",source_period="2026 Q3",source_release_date=stamp)]
        with patch.object(sp,"datetime") as clock:
            clock.now.return_value=datetime(2027,1,28,14,tzinfo=timezone.utc)
            releases,errors=sp.release_dates(items,{})
        self.assertFalse(errors)
        self.assertEqual(releases["BEA · Real GDP"]["period"],"2026 Q4")
        self.assertEqual(releases["BEA · Real GDP"]["date"],stamp)

    def test_production_and_utilization_have_distinct_units_and_no_interpolation(self):
        frame=pd.DataFrame({'observation_date':['2016-01-01','2016-02-01','2016-03-01']})
        for code in sp.PRODUCTION_CODES:frame[code]=[100,101,102]
        for _,_,code in sp.CAPACITY_SPECS:frame[code]=[75,np.nan,76]
        items={s['id']:s for s in sp.parse_production(frame.to_csv(index=False).encode())}
        self.assertEqual(len(items),len(sp.PRODUCTION_SPECS)+len(sp.CAPACITY_SPECS)+1)
        for key,_,_ in sp.CAPACITY_SPECS:
            s=items[key];self.assertEqual(s['unit'],'percent');self.assertEqual(s['measure_type'],'utilization')
            self.assertEqual(s['_rates']['reported'].iloc[-1],76)
            self.assertTrue(pd.isna(s['_rates']['reported'].iloc[1]))
            self.assertTrue(s['_rates']['year'].isna().all())
        self.assertAlmostEqual(items['ip_business_equipment']['_rates']['monthly'].iloc[-1],100/101)

    def test_personal_income_source_units_and_missing_months(self):
        items=sp.parse_income(b'observation_date,RPI,DSPIC96\n2016-01-01,100,90\n2016-02-01,.,.\n2016-03-01,102,92\n');s=items[0]
        self.assertEqual(s['code'],'RPI')
        self.assertEqual(s['level_unit'],'Billions of chained 2017 dollars, SAAR')
        self.assertTrue(pd.isna(s['_rates']['monthly'].loc['2016-03']))
        self.assertEqual(items[1]['code'],'DSPIC96')
        self.assertEqual(items[1]['_levels'].iloc[-1],92)
        self.assertTrue(pd.isna(items[1]['_rates']['monthly'].loc['2016-03']))
        with self.assertRaises(ValueError):sp.parse_income(b'observation_date,WRONG\n2016-01-01,100\n')

    def test_beige_book_preserves_release_gaps_and_rejects_invalid_values(self):
        raw=b'MonthEnd,SCB_Sentiment,BBSCDI\n2016-01-31,-0.1,0\n2016-03-31,0.2,10\n'
        a,b=sp.parse_beige(raw)
        self.assertEqual(a['_levels'].dropna().tolist(),[0,10])
        self.assertTrue(pd.isna(a['_levels'].loc['2016-02']))
        self.assertEqual(b['_rates']['reported'].dropna().tolist(),[-.1,.2])
        self.assertTrue(b['_rates']['year'].isna().all())
        with self.assertRaises(ValueError):sp.parse_beige(raw.replace(b'0.2,10',b'1.2,10'))
        with self.assertRaises(ValueError):sp.parse_beige(raw.replace(b'2016-03-31',b'2016-01-31'))
        with self.assertRaises(ValueError):sp.parse_beige(raw.replace(b'0.2,10',b'0.2,'))
        with self.assertRaises(ValueError):sp.parse_beige(raw.replace(b'2016-03-31',b'2016-03-15'))

    def test_beige_book_release_date_matches_data_vintage(self):
        items=sp.parse_beige(b'MonthEnd,SCB_Sentiment,BBSCDI\n2016-01-31,.1,10\n2016-03-31,.2,12\n')
        records,errors=sp.release_dates(items,{},lambda _:b'<strong>Updated</strong>: April 1, 2016')
        self.assertFalse(errors)
        self.assertEqual(records[sp.BEIGE_SOURCE]['date'],'2016-04-01')
        records,errors=sp.release_dates(items,{},lambda _:b'Updated: February 1, 2016')
        self.assertFalse(records);self.assertTrue(errors)

    def test_official_quarterly_pce_companions(self):
        d=json.loads((sp.ROOT/'spending-data.json').read_text())
        for s in d['series']:
            if s['id'] not in {spec[0] for spec in sp.PCE_SPECS}:continue
            q=s['quarterly'];self.assertEqual(q['aggregation'],'BEA published quarterly levels')
            self.assertLessEqual(q['through'],s['through'])
            self.assertTrue(all(v is None for v in q['rates']['monthly']))
            self.assertTrue(all(v is None for date,v in zip(d['dates'],q['levels']) if int(date[-2:])%3))
            i=d['dates'].index(q['through'])
            self.assertAlmostEqual(q['rates']['three'][i],((q['levels'][i]/q['levels'][i-3])**4-1)*100,places=5)

    def test_growth_uses_levels_not_saar_twice_and_keeps_gaps(self):
        dates=pd.period_range('2016-01','2017-03',freq='M')
        values=pd.Series([100*(1.01**i) for i in range(len(dates))],index=dates)
        item=sp.activity('test','Test','BEA',values,'Households','Definition')
        self.assertAlmostEqual(item['_rates']['monthly'].iloc[-1],1)
        self.assertAlmostEqual(item['_rates']['annualized'].iloc[-1],(1.01**12-1)*100)
        self.assertAlmostEqual(item['_rates']['three'].iloc[-1],(1.01**12-1)*100)
        values=values.drop(pd.Period('2016-12',freq='M'))
        item=sp.activity('test','Test','BEA',values,'Households','Definition')
        self.assertTrue(pd.isna(item['_rates']['monthly'].loc['2017-01']))
        self.assertTrue(pd.isna(item['_rates']['three'].loc['2017-03']))
        with self.assertRaises(ValueError):sp.activity('test','Test','BEA',pd.Series([0,100],index=dates[:2]),'Households','Definition')

    def test_quarterly_growth_is_not_monthly_interpolation(self):
        dates=pd.period_range('2015Q1','2016Q1',freq='Q-DEC').asfreq('M','end')
        values=pd.Series([100,101,102,103,104],index=dates)
        s=sp.activity('test','Test','BEA',values,'Government','Definition',quarterly=True)
        self.assertAlmostEqual(s['_rates']['year'].iloc[-1],4)
        self.assertAlmostEqual(s['_rates']['three'].iloc[-1],((104/103)**4-1)*100)
        self.assertTrue(s['_rates']['monthly'].isna().all())
        self.assertEqual(s['source_period'],'2016 Q1')
        monthly=s['_rates']['year'].reindex(pd.period_range('2015-03','2016-03',freq='M'))
        self.assertTrue(pd.isna(monthly.loc['2016-02']))

    def test_bea_duplicate_aggregates_must_match(self):
        rows=[[None]*6 for _ in range(10)]
        rows[4][0]='Data published November 25, 2026'
        rows[7]=['Line',None,None,'2026M08','2026M09','2026M10']
        rows[8]=[1,'Real PCE','DPCERX',100,101,102]
        rows[9]=[2,'Real PCE','DPCERX',100,101,999]
        out=BytesIO();pd.DataFrame(rows).to_excel(out,sheet_name='T000-M',header=False,index=False)
        with self.assertRaises(ValueError):sp.bea_table(out.getvalue(),'T000-M',['DPCERX'])

    def test_news_monthly_mean_preserves_daily_source_and_partial_month(self):
        raw=b'date,Daily news sentiment\n01/01/2016,-.1\n01/03/2016,.3\n02/01/2016,-.2\n'
        s=sp.parse_news(raw)[0]
        self.assertAlmostEqual(s['_rates']['reported'].loc['2016-01'],.1)
        self.assertAlmostEqual(s['_rates']['reported'].loc['2016-02'],-.2)
        self.assertEqual(s['source_as_of'],'2016-02-01')
        self.assertTrue(s['partial_month'])
        self.assertTrue(s['_rates']['year'].isna().all())
        self.assertIn('Shapiro',s['definition'])
        with self.assertRaises(ValueError):sp.parse_news(raw+ b'02/01/2016,.5\n')

    def test_business_dates_and_negative_diffusion_indexes(self):
        raw=b'DATE,GAC,GAF,CEF\nMay-68,-10,20,0\nJun-68,0,-20,10\n'
        items=sp.parse_philly(raw)
        self.assertEqual(str(items[0]['_rates']['reported'].index[0]),'1968-05')
        self.assertEqual(items[0]['_rates']['reported'].iloc[0],-10)
        self.assertIn('regional',items[0]['definition'])
        self.assertEqual(items[2]['_rates']['reported'].iloc[-1],10)

    def test_date_outage_preserves_only_exact_matching_vintage(self):
        member=dict(source='SF Fed · News sentiment',through='2026-11',source_as_of='2026-11-22')
        old={'SF Fed · News sentiment':{'date':'2026-11-23','period':'2026-11-22','kind':'Updated','url':sp.NEWS_PAGE}}
        def failed(_):raise OSError('unavailable')
        found,errors=sp.release_dates([member],old,failed)
        self.assertEqual(found,old);self.assertTrue(errors)
        member['source_as_of']='2026-11-29'
        found,errors=sp.release_dates([member],old,failed)
        self.assertEqual(found,{})

    def test_snapshot_complete_consistent_units_and_real_history(self):
        d=json.loads((sp.ROOT/'spending-data.json').read_text())
        self.assertEqual({s['id'] for s in d['series'] if not s.get('chart_only')},sp.ALL_IDS)
        nominal=[s for s in d['series'] if s.get('chart_only')]
        self.assertEqual({s['id'] for s in nominal},sp.NOMINAL_IDS)
        for s in nominal:
            self.assertTrue(s['dashboard_only'])
            self.assertEqual(s['price_basis'],'Nominal')
            self.assertIn('current dollars',s['level_unit'])
            self.assertIsNotNone(s['levels'][d['dates'].index(s['through'])])
            self.assertIn(s['source'],d['source_releases'])
            if s['id'] in ('nominal_inventory_investment','nominal_net_exports'):
                self.assertEqual(set(s['rates']),{'reported'})
                self.assertTrue(any(x<0 for x in s['levels'] if x is not None))
        d['series']=[s for s in d['series'] if not s.get('chart_only')]
        ids=[key for _,keys,_ in d['groups'] for key in keys]
        self.assertEqual(len(ids),len(set(ids)))
        self.assertEqual(len(d['series']),len(sp.ALL_IDS))
        self.assertEqual({s['id'] for s in d['series'] if s['id'].startswith('epu')},{'epu','epu_monetary','epu_fiscal'})
        self.assertEqual({s['id'] for s in d['series'] if s['id'].startswith('shortage')},{'shortage'})
        self.assertIsInstance(d['source_releases'],dict)
        for s in d['series']:
            with self.subTest(series=s['id']):
                for values in s['rates'].values():self.assertEqual(len(values),len(d['dates']))
                values=s['rates'].get('reported') or s['rates']['year']
                latest=s.get('levels',values)
                self.assertIsNotNone(latest[d['dates'].index(s['through'])])
                baseline=[v for date,v in zip(d['dates'],values) if '2016-01'<=date<='2019-12' and v is not None]
                self.assertEqual(len(baseline),0 if s.get('benchmark_unavailable') else 16 if s['frequency']=='Quarterly' else 32 if s.get('observation_schedule')=='beige_book' else 48)
                if not s.get('benchmark_unavailable'):self.assertGreater(np.std(baseline,ddof=1),0)
                if s['measure_type']=='sentiment':self.assertEqual(s['unit'],'index')
                elif s['measure_type']=='gdp_contribution':self.assertEqual(s['unit'],'pp')
                elif s['measure_type']=='reported':
                    self.assertEqual(s['unit'],'index_level' if s['id'] in
                                     {'cfnai','cfnai_ma3','cfnai_diffusion'} else 'percent')
                    self.assertEqual(set(s['rates']),{'reported'})
                else:self.assertEqual(len(s['levels']),len(d['dates']))
                if s['frequency']=='Quarterly':
                    self.assertTrue(all(v is None for date,v in zip(d['dates'],values) if int(date[-2:])%3))
                r=d['source_releases'].get(s['source'])
                # A temporary date-page outage must not block the next refresh.
                if r:
                    self.assertEqual(r['period'],s.get('source_period') or s.get('source_as_of') or s['through'])
                    self.assertLessEqual(r['date'],datetime.now(timezone.utc).date().isoformat())

    def test_independent_source_failure_keeps_old_data_and_publishes_valid_revision(self):
        old=json.loads((sp.ROOT/'spending-data.json').read_text())
        by={s['id']:deepcopy(s) for s in old['series']}
        pce=[by[s[0]] for s in sp.PCE_SPECS]
        i=old['dates'].index(pce[0]['through']);pce[0]['rates']['year'][i]+=.1
        # Another source can advance the calendar while production is unavailable.
        news=deepcopy(by['news_sentiment'])
        next_month=pd.Period(old['dates'][-1],freq='M')+1
        news['through']=str(next_month)
        news['_rates']={h:pd.Series(v+[.2 if h=='reported' else np.nan],index=pd.period_range(old['dates'][0],next_month,freq='M')) for h,v in news['rates'].items()}
        def fetch(url):
            if url in sp.PRODUCTION_URLS or url.startswith('https://www.federalreserve.gov/releases/g17/ipdisk/'):raise OSError('temporary outage')
            return b'fixture'
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'spending-data.json').write_text(json.dumps(old))
            (root/'data.json').write_bytes((sp.ROOT/'data.json').read_bytes())
            with patch.object(sp,'ROOT',root),patch.object(sp,'fetch',fetch),patch.object(sp,'parse_pce',return_value=pce),patch.object(sp,'parse_gdp',return_value=[by[s[0]] for s in sp.GDP_SPECS+sp.OVERVIEW_SPECS]),patch.object(sp,'parse_manufacturing',return_value=[by[prefix+v[0]] for v in sp.M3_SPECS for prefix in ('real_','nominal_')]),patch.object(sp,'parse_michigan',return_value=[by[k] for k in ('consumer_sentiment','consumer_conditions','consumer_expectations')]),patch.object(sp,'parse_philly',return_value=[by[k] for k in ('business_conditions','business_outlook','business_capex_outlook')]),patch.object(sp,'parse_news',return_value=[news]),patch.object(sp,'release_dates',return_value=(deepcopy(old['source_releases']),[])):
                with self.assertRaisesRegex(RuntimeError,'temporary outage'):sp.run()
            new=json.loads((root/'spending-data.json').read_text());current={s['id']:s for s in new['series']}
            self.assertEqual(current['industrial_production']['levels'][:-1],by['industrial_production']['levels'])
            self.assertIsNone(current['industrial_production']['levels'][-1])
            self.assertEqual(new['dates'][-1],str(next_month))
            self.assertAlmostEqual(current['real_pce']['rates']['year'][i],pce[0]['rates']['year'][i],places=6)
            self.assertEqual(set(current),sp.ALL_IDS | (set(by)&sp.NOMINAL_IDS))
            for key in set(by)&sp.NOMINAL_IDS:
                self.assertEqual(current[key]['levels'][:-1],by[key]['levels'])
                self.assertIsNone(current[key]['levels'][-1])

    def test_manufacturing_nominal_growth_and_separate_price_adjustment(self):
        f=pd.DataFrame({'observation_date':['2016-01-01','2016-02-01']})
        for code in sp.M3_CODES:f[code]=[100,110]
        items=sp.parse_manufacturing(f.to_csv(index=False).encode())
        self.assertEqual(len(items),14)
        for s in items:
            if s['price_basis']=='Nominal':
                self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],10)
                self.assertEqual(s['measure_type'],'nominal_activity')
            else:
                self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],0)
                self.assertEqual(s['deflator_through'],'2016-02')
                self.assertIn('approximate volume proxy',s['definition'])
        # A pending price month limits only the adjusted estimate, not nominal data.
        f.loc[2]=['2016-03-01']+[121]*len(sp.M3_CODES)
        for code in sp.DEFLATORS:f.loc[2,code]=np.nan
        delayed=sp.parse_manufacturing(f.to_csv(index=False).encode())
        for s in delayed:self.assertEqual(s['through'],'2016-02' if s['price_basis']!='Nominal' else '2016-03')
        # The full monthly panel is mandatory, preventing silent multi-series truncation.
        with self.assertRaises(ValueError):sp.parse_manufacturing(f.drop(columns=sp.M3_CODES[-1]).to_csv(index=False).encode())
