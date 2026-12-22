"""補漏：重新配詞之後才出現、還沒有中韓釋義的詞"""
import json,jm,collections,re,glob
from texts_spec import T
from dictfull import rec
E,F=jm.get(); HJ=json.load(open('.cache/hanja_words.json')); TR=json.load(open('.cache/trad.json')); G=set()
for p in glob.glob('../raw/gloss/g*.tsv'):
    for l in open(p,encoding='utf-8'):
        a=l.split('\t'); 
        if a[0].isdigit(): G.add(int(a[0]))
cnt=collections.Counter(); core=set()
LONG={'botchan','kokoro','ningen','shayo','shunkin','kaze','inei','kojin','yaneura'}
for t in T:
    d=json.load(open(f'.cache/t_{t}.json'))
    for i,c in d['ids']:
        cnt[i]+=c
        if t not in LONG and T[t][1]<=12 or t=='buntai': core.add(i)
rows=[]
for i,c in cnt.most_common():
    e=E[i]
    if i in G or not(c>=2 or i in core) or set(e['s'][0]['p'])<={'助','助動','だ'}: continue
    r=rec(e); w=(r[1] or r[2])[0]; ko=(HJ.get(''.join(TR.get(x,x) for x in w)) or HJ.get(w) or '') if re.fullmatch('[一-龯々]{2,}',w) else ''
    rows.append([str(i),w,r[2][0] if r[2] else '',r[3][0][0],' / '.join(s[1] for s in r[3][:3])[:110],ko])
print(len(rows),sum(1 for i in cnt if i in G)/len(cnt),sum(c for i,c in cnt.items() if i in G)/sum(cnt.values()))
N=2
for n in range(N):
    b=sorted(rows[n::N],key=lambda x:x[1]); open(f'../raw/gloss/in-{10+n}.tsv.in','w').write('\n'.join('\t'.join(x) for x in b)+'\n')
