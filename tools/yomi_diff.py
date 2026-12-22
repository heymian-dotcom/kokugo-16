"""UniDic（本文に使った読み）と IPADIC の読みが食い違う所を集める → .cache/yomi.json"""
import json,re,collections
from texts_spec import T
I=json.load(open('.cache/ipa.json')); SEG=re.compile(r'\{([^{}:;]+)([:;])([^{}]+)\}')
hira=lambda s:''.join(chr(ord(c)-0x60) if 'ァ'<=c<='ヶ' else c for c in s)
isk=lambda s:re.search('[一-龯々〆仝㐀-䶵]',s)
out=[]; tot=0; pat=collections.Counter()
for id in T:
    d=json.load(open(f'.cache/t_{id}.json')); n=0
    for pi,q in enumerate(q for x in d['parts'] for q in x['p']):
        A=I[id][pi]
        if not q or not A: continue
        plain=''; spans=[]  # 我々の読み：文字位置→かな
        for t in q[2]:
            m=t if isinstance(t,str) else t[0]; k=0
            for x in SEG.finditer(m):
                plain+=m[k:x.start()]; a=len(plain); plain+=x.group(1); spans.append((a,len(plain),x.group(3),x.group(2)==';')); k=x.end()
            plain+=m[k:]
        def read(a,b):
            o='';p=a;auto=False
            for x,y,r,z in spans:
                if x>=a and y<=b: o+=hira(plain[p:x])+r; p=y; auto|=z
                elif x<b and y>a: return None,False
            return o+hira(plain[p:b]),auto
        for a,b,r in A:
            if not r or not isk(plain[a:b]): continue
            mine,auto=read(a,b); tot+=1
            if mine is None or not auto or isk(mine): 
                if mine and isk(mine): out.append((id,pi,a,b,plain[a:b],mine,r,plain[max(0,a-14):a]+'【'+plain[a:b]+'】'+plain[b:b+14])); pat[plain[a:b],mine,r]+=1
                continue
            nz=lambda s:s.replace('づ','ず').replace('ぢ','じ').replace('ー','')
            if nz(mine)!=nz(r): out.append((id,pi,a,b,plain[a:b],mine,r,plain[max(0,a-14):a]+'【'+plain[a:b]+'】'+plain[b:b+14])); pat[plain[a:b],mine,r]+=1
json.dump(out,open('.cache/yomi.json','w'),ensure_ascii=False)
c=collections.Counter(x[0] for x in out); print(tot,len(out),len(pat)); print(sum(v for k,v in c.items() if T[k][1]<=12), sum(v for k,v in c.items() if T[k][1]>12)); print(pat.most_common(60))
