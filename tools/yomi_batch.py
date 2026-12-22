import json,collections,re
from texts_spec import T
Y=json.load(open('.cache/yomi.json'))
OK={('云っ','いっ'),('云','い'),('明智','あけち'),('或','あ'),('了','しま'),('言う','ゆう'),('這入っ','はいっ'),('春琴','はること'),('私','わたくし'),('私','わたし'),('正','ただし'),('佐','すけ'),('身体','からだ'),('言','い'),('お母さま','おかあさま'),('日本人','にっぽんにん')}
def nani(x): return x[4]=='何'
L=[x for x in Y if (x[4],x[5]) not in OK and not nani(x)]
L.sort(key=lambda x:(x[4],x[5],x[6]))
print(len(L)); json.dump(L,open('.cache/yomi_items.json','w'),ensure_ascii=False)
N=10
import os; os.makedirs('../raw/yomi',exist_ok=True)
sz=len(L)//N+1
for n in range(N):
    with open(f'../raw/yomi/in-{n}.tsv','w') as f:
        for i in range(n*sz,min(len(L),(n+1)*sz)):
            x=L[i]; f.write(f"{i}\t{x[4]}\t{x[5]}\t{x[6]}\t{x[7]}\t{x[0]}\n")
# 校讀用：核心課文，注音寫在（）內
core=[t for t in T if T[t][1]<=12 and t not in('botchan','kokoro','inei','kojin','kaika','shikan','fugaku')]
SEG=re.compile(r'\{([^{}:;]+)([:;])([^{}]+)\}')
sizes={}
for t in core:
    d=json.load(open(f'.cache/t_{t}.json')); o=[]
    for x in d['parts']:
        for q in x['p']:
            if q: o.append(SEG.sub(lambda m:m.group(1) if m.group(2)==':' else f'{m.group(1)}（{m.group(3)}）',''.join(k if isinstance(k,str) else k[0] for k in q[2])))
    open(f'../raw/yomi/proof-{t}.txt','w').write('\n'.join(o)); sizes[t]=d['n']
b=[[] for _ in range(N)]; w=[0]*N
for t in sorted(core,key=lambda t:-sizes[t]): i=w.index(min(w)); b[i].append(t); w[i]+=sizes[t]
json.dump(b,open('.cache/proof.json','w')); print(w); print(json.dumps(b))
