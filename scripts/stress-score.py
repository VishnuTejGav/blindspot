"""Frozen reference split and descriptive operating characteristics."""
import hashlib, json, statistics
from independent import root, gt, read, eligibility

log=read('stress/requests.json')
pairs=[]
splits={}
for num,*_ in read('stress/topics.json'):
    tid='sysrev-'+str(num)
    ref,_=eligibility(next(t for t in gt if t['id']==tid))
    ordered=sorted(ref,key=lambda x:hashlib.sha256(('stress-v1|'+x).encode()).digest())
    visible=set(ordered[:(len(ref)+2)//3])
    hidden=ref-visible
    assert visible and hidden and visible.isdisjoint(hidden)
    splits[tid]=dict(visible=sorted(visible),withheld=sorted(hidden))
    arms={r['arm']:{x['id'] for x in r['results']} for r in log if r['topic']==tid and r['status']==200}
    if 0 not in arms:continue
    base=arms[0]
    for i,test in arms.items():
        if not i:continue
        # Decisions use visible IDs and the query class only.
        warnings=dict(paired=bool(visible & (base-test)),absence=bool(visible-test),
                      changed=test!=base,syntax=i in [4,5,6])
        before=hidden&test
        after=hidden&base
        pairs.append(dict(topic=tid,arm=i,warnings=warnings,seedObserved=len(base&visible),
          missing=sorted(visible&(base-test)),gained=sorted(visible&(test-base)),withheld=len(hidden),
          harmful=len(before)<len(after),lost=sorted(after-before),added=sorted(before-after),
          baseline=len(after),variant=len(before),unique=len(test),union=len(test|base)))

def report(sub):
    result=dict(n=len(sub),harm=sum(p['harmful'] for p in sub),
                anyLoss=sum(bool(p['lost']) for p in sub),seedCoverage=sum(p['seedObserved']>0 for p in sub),
                withheld=sum(p['withheld'] for p in sub),baseline=sum(p['baseline'] for p in sub),
                variant=sum(p['variant'] for p in sub),screen=sum(p['unique'] for p in sub),
                union=sum(p['union'] for p in sub))
    for key in ('paired','absence','changed','syntax'):
        flagged=[p for p in sub if p['warnings'][key]]
        tp=sum(p['harmful'] for p in flagged)
        result[key]=dict(tp=tp,fp=len(flagged)-tp,recovered=sum(len(p['lost']) for p in flagged),
                         sacrificed=sum(len(p['added']) for p in flagged))
    return result
stats={'all':report(pairs)}
for i in range(1,9):
    stats[i]=report([p for p in pairs if p['arm']==i])
    print(i,*(stats[i][k] for k in ['harm','baseline','variant','paired','screen']))
print(stats['all'])
requests=[r for r in log if r['topic']!='identity']
print('requests, success, elapsed ms, median ms, distinct topic-IDs',len(requests),sum(r['status']==200 for r in requests),
      sum(r['ms'] for r in requests),statistics.median(r['ms'] for r in requests),
      len({(r['topic'],x['id']) for r in requests for x in r['results']}))
(root/'stress/scores.json').write_text(json.dumps(dict(stats=stats,splits=splits,pairs=pairs),indent=2)+'\n',encoding='utf8',newline='\n')
