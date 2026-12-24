# Random rules of repetition, and the days python-dateutil finds for them.
import random, json, sys
from datetime import date, datetime
from dateutil.rrule import rrulestr
random.seed(int(sys.argv[1]) if len(sys.argv)>1 else 7)
W=['MO','TU','WE','TH','FR','SA','SU']
out=[]
while len(out)<4000:
    f=random.choice(['DAILY','WEEKLY','MONTHLY','MONTHLY','YEARLY'])
    s=date(random.randint(2015,2027),random.randint(1,12),random.randint(1,28) if random.random()<.8 else 28)
    if random.random()<.12:
        try: s=s.replace(day=random.choice([29,30,31]))
        except ValueError: pass
    p=[f'FREQ={f}']
    if random.random()<.5: p.append(f'INTERVAL={random.choice([1,1,2,3,4,6])}')
    if f=='DAILY' and random.random()<.4: p.append('BYDAY='+','.join(random.sample(W,random.randint(1,6))))
    if f=='WEEKLY' and random.random()<.7: p.append('BYDAY='+','.join(random.sample(W,random.randint(1,7))))
    if f=='WEEKLY' and random.random()<.3: p.append('WKST='+random.choice(['SU','MO']))
    if f in('MONTHLY','YEARLY'):
        k=random.random()
        if f=='YEARLY' and random.random()<.7: p.append('BYMONTH='+','.join(map(str,random.sample(range(1,13),random.randint(1,3)))))
        has=any(x.startswith('BYMONTH=') for x in p)
        if k<.35: p.append('BYMONTHDAY='+','.join(map(str,random.sample(list(range(1,32))+[-1,-2,-5],random.randint(1,4)))))
        elif k<.75 and (f=='MONTHLY' or has):
            num=random.random()<.65  # dateutil joins "TU,4SA" with an and, RFC 5545 says or: never mixed here
            p.append('BYDAY='+','.join((str(random.choice([1,2,3,4,5,-1,-2])) if num else '')+w for w in random.sample(W,random.randint(1,3))))
        if random.random()<.25 and any(x.startswith(('BYDAY','BYMONTHDAY')) for x in p): p.append('BYSETPOS='+random.choice(['1','-1','2','1,-1']))
        if f=='YEARLY' and any(x.startswith('BYMONTHDAY') for x in p) and not has: continue
    r=random.random()
    if r<.15: p.append(f'COUNT={random.randint(1,30)}')
    elif r<.3: p.append('UNTIL='+date(s.year+random.randint(0,3),random.randint(1,12),random.randint(1,28)).strftime('%Y%m%d'))
    rule=';'.join(p)
    try: it=iter(rrulestr(rule,dtstart=datetime(s.year,s.month,s.day)))
    except Exception as e: continue
    days=[]
    for d in it:
        if d.year>s.year+390: break
        days.append(d.strftime('%Y-%m-%d'))
        if len(days)>=40: break
    out.append({'start':s.isoformat(),'rule':rule,'days':days})
print(json.dumps(out))
