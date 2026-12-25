"""Offline audit. Read labels and ranked records independently of saved metric rows."""
import json, math, random, itertools, statistics as st
from pathlib import Path
from fractions import Fraction
from datetime import datetime
from collections import Counter

root = Path('benchmark')
read = lambda path: json.loads((root/path).read_text(encoding='utf8'))
gt = read('ground-truth/sysrev-ground-truth.json')['topics']
metadata = {w['id']:w for r in read('stress/requests.json') if r['topic']=='identity' for w in r['results']}
def eligibility(t):
    good, errors = set(), Counter()
    for uid, pmid in zip(t['includedOpenAlexIds'],t['includedPmidsResolved'],strict=True):
        work = metadata.get(uid,{})
        day = work.get('publication_date')
        if work.get('ids',{}).get('pmid','').rstrip('/').split('/')[-1]!=pmid: errors['unconfirmed']+=1
        elif not day: errors['undated']+=1
        elif day<t['dateFromIso']: errors['early']+=1
        elif day>t['dateToIso']: errors['late']+=1
        else: good.add(uid)
    return good,errors

def paired(diff):
    nz=[x for x in diff if x]
    n=len(nz)
    wins=sum(d>0 for d in nz)
    ranks=[sum(2*(abs(y)<abs(x))+(abs(y)==abs(x)) for y in nz)+1 for x in nz]
    value=abs(sum(r if x>0 else -r for x,r in zip(nz,ranks)))
    count=sum(abs(sum(a*b for a,b in zip(s,ranks)))>=value for s in itertools.product([-1,1],repeat=n))
    sign=min(1,2*sum(math.comb(n,i) for i in range(min(wins,n-wins)+1))/2**n)
    return dict(wins=wins,losses=n-wins,ties=len(diff)-n,sign=sign,exact=count/2**n)

def ci(values):
    rng=random.Random(42)
    n=len(values)
    samples=sorted(sum(rng.choices(values,k=n))/n for _ in range(10000))
    return [st.mean(values),samples[249],samples[9749]]

def run():
    raw=[json.loads(s) for s in (root/'external/sysrev-overall-collection.jsonl').read_text(encoding='utf8').splitlines() if s.strip()]
    chosen={}
    for r in raw:
        k=r['title'].strip().lower()
        if k not in chosen or len(r['included_studies'])>len(chosen[k]['included_studies']):chosen[k]=r
    topics={'sysrev-'+str(x['id']):x for x in chosen.values() if len(x['included_studies'])>=4}
    assert set(topics)=={t['id'] for t in gt}
    print('rows/titles/topics',len(raw),len(chosen),len(gt))
    for f in sorted((root/'results').glob('pilot*.json')):
        a=json.loads(f.read_text(encoding='utf8'))
        for m in a['topicArmMetrics']:
            req=[r for r in a['rawRequests'] if r['topicId']==m['topicId'] and r['ok']]
            ids=lambda key:{w['id'] for r in req if r['arm'].startswith(key) for w in r['results']}
            u,b=ids(m['arm']),ids('B')
            total=sum(len(r['results']) for r in req if r['arm']==m['arm'])
            assert (len(u),total,len(u-ids('A')),len(u-b),len(b-u))==tuple(m[x] for x in ('uniqueWorkIds','slotsReturned','outsideArmA','outsideArmB','armBAbsent'))
        print(f.name,len(a['rawRequests']),Counter(r['status'] for r in a['rawRequests']),len(a['topicArmMetrics']))
    a=read('results/round2-sysrev34-k60.json')
    table=[]; errors=Counter()
    for t in gt:
        tid=t['id']; orig=topics[tid]; plan=a['topicPlans'][tid]
        for key in ['from','to']:
            assert datetime.strptime(orig['Date_'+key],'%d/%m/%Y').date().isoformat()==t['date'+key.title()+'Iso']
        assert set(t['includedPmidsResolved'])<=set(map(str,orig['included_studies']))
        ref=set(t['includedOpenAlexIds']); eligible,err=eligibility(t);errors.update(err)
        sets={}
        for arm,spec in plan['armQueries'].items():
            req=[r for r in a['rawRequests'] if r['topicId']==tid and r['arm']==arm]
            ok=[r for r in req if r['ok']]
            assert [(r['query'],r['perPage']) for r in ok]==[(s['query'],s['perPage']) for s in spec]
            assert all(r['dateToIso']==t['dateToIso'] for r in ok)
            lists=[[w['id'] for w in r['results']] for r in ok]
            ids=list(dict.fromkeys(x for row in itertools.zip_longest(*lists) for x in row if x))
            j=int(arm[0]);sets[j]=set(ids)
            k=sum(map(len,lists));u=len(ids);h=len(ref&sets[j]);n=len(ref)
            hits=lambda depth:len(ref.intersection(ids[:depth]))
            metrics=dict(requestsMade=len(req),failedRequests=len(req)-len(ok),slotBudget=sum(r['perPage'] for r in req),
              slotsReturned=k,uniqueIds=u,duplicateRate=1-u/k if k else 0,includedTotal=n,hits=h,recall=h/n,
              precisionLowerBound=h/max(1,u),f1=2*h/(n+u),precisionAt10=hits(10)/max(1,min(u,10)),
              recallAt10=hits(10)/n,recallAt20=hits(20)/n,recallAt60=hits(60)/n,relevantPer60Screened=60*h/max(1,u),
              meanLatencyMs=st.mean(r['latencyMs'] for r in req),nominalCostUsd=.001*len(ok),costPerRelevantUsd=.001*len(ok)/h if h else None)
            for i in (2,3):
                control={w['id'] for r in a['rawRequests'] if r['topicId']==tid and r['arm'][0]==str(i) and r['ok'] for w in r['results']}
                metrics['relevantOutsideArm'+str(i)]=len((sets[j]-control)&ref)
                metrics['relevantLostVsArm'+str(i)]=len((control-sets[j])&ref)
                metrics['jaccardVsArm'+str(i)]=len(sets[j]&control)/max(1,len(sets[j]|control))
            saved=next(m for m in a['topicArmMetrics'] if m['topicId']==tid and m['arm']==arm)
            for key,v in metrics.items():
                tol={'meanLatencyMs':.051,'relevantPer60Screened':.00051,'costPerRelevantUsd':.0000051}.get(key,.000051)
                assert v==saved[key] or abs(v-saved[key])<tol,(tid,arm,key,v,saved[key])
            table.append(dict(topic=tid,arm=j,eligible=len(eligible),eligibleHits=len(eligible&sets[j]),first20=hits(20),
              same=ok[0]['query']==plan['r2Baseline'],live=plan['aiProviderUsed']=='gemini',**metrics))
    print('exclusions',errors,'unique',len(metadata))
    rows=[];tests=[]
    for i in range(1,9):
        sub=[x for x in table if x['arm']==i]
        total=lambda key:sum(x[key] for x in sub)
        avg=lambda key:total(key)/len(sub)
        h=total('hits')
        row=dict(arm=i,hits=h,macro=ci([x['recall'] for x in sub]),micro=h/total('includedTotal'),eligible=total('eligible'),eligibleHits=total('eligibleHits'),
            eligibleMacro=st.mean(x['eligibleHits']/x['eligible'] for x in sub if x['eligible']),
            requests=total('requestsMade'),failures=total('failedRequests'),returned=total('slotsReturned'),unique=total('uniqueIds'),
            duplicates=avg('duplicateRate'),pooledDup=1-total('uniqueIds')/total('slotsReturned'),sameBaseline=total('same'),
            empty=sum(not x['uniqueIds'] for x in sub),below20=sum(x['uniqueIds']<20 for x in sub),first20=total('first20'),
            hitTopics=sum(x['hits']>0 for x in sub),liveHits=sum(x['hits'] for x in sub if x['live']),
            costPerHit=total('nominalCostUsd')/h,avgPageMs=avg('meanLatencyMs'),
            **{key:avg(key) for key in ['precisionLowerBound','f1','precisionAt10','recallAt10','recallAt20','recallAt60','relevantPer60Screened']},
            **{key:total(key) for key in sub[0] if key.startswith(('relevantOutside','relevantLost'))})
        rows.append(row)
        if i<8:
            ds=[Fraction(x['hits']-y['hits'],x['includedTotal']) for x,y in zip([z for z in table if z['arm']==8],sub)]
            tests.append(dict(arm=i,delta=ci(list(map(float,ds))),**paired(ds)))
    last=0
    for i,p in enumerate(sorted(tests,key=lambda x:x['exact'])):
        last=p['holm']=min(1,max(last,p['exact']*(7-i)))
    for r in rows: print(*[round(r[k],5) for k in 'arm hits micro eligible eligibleHits eligibleMacro returned unique duplicates pooledDup sameBaseline empty below20 first20 hitTopics liveHits'.split()], [round(v,5) for v in r['macro']])
    print(tests)
    (root/'stress/audit.json').write_text(json.dumps(dict(rows=rows,tests=tests,exclusions=errors,topics=table),indent=2)+'\n',encoding='utf8',newline='\n')
if __name__=='__main__':run()
