"""把課文用到的詞分批，交給撰寫者補中文和韓文。raw/gloss/in-NN.tsv：編號 詞 讀音 詞性 英文 韓文候選"""
import json,jm,collections,re,glob,os
from texts_spec import T
from dictfull import rec
E,F=jm.get(); HJ=json.load(open('.cache/hanja_words.json')); TR=json.load(open('.cache/trad.json'))
cnt=collections.Counter(); core=set(); eg={}
LONG={'botchan','kokoro','ningen','shayo','shunkin','kaze','inei','kojin','yaneura'}
for t in T:
    d=json.load(open(f'.cache/t_{t}.json'))
    for i,c in d['ids']:
        cnt[i]+=c
        if t not in LONG and T[t][1]<=12: core.add(i)
S=sorted((i for i,c in cnt.items() if c>=3 or i in core),key=lambda i:-cnt[i])
SKIP={'助','助動','だ'}
rows=[]
for i in S:
    e=E[i]; r=rec(e); w=(r[1] or r[2])[0]
    if set(e['s'][0]['p'])<=SKIP: continue
    ko=HJ.get(''.join(TR.get(c,c) for c in w)) or HJ.get(w) or '' if re.fullmatch('[一-龯々]{2,}',w) else ''
    rows.append([str(i),w,r[2][0] if r[2] else '',r[3][0][0],' / '.join(s[1] for s in r[3][:3])[:110],ko])
N=10; import math
os.makedirs('../raw/gloss',exist_ok=True)
for n in range(N):
    b=sorted(rows[n::N],key=lambda x:x[1]); open(f'../raw/gloss/in-{n}.tsv.in','w').write('\n'.join('\t'.join(x) for x in b)+'\n')
print(len(rows),len(rows)//N)
