"""找出可疑的詞條配對：配到冷門詞條，但同一寫法另有常用詞條"""
import json,glob,collections,re,jm
E,F=jm.get(); c=collections.Counter(); eg={}
SEG=re.compile(r'\{([^{}:;]+)([:;])([^{}]+)\}')
for f in glob.glob('.cache/t_*.json'):
    d=json.load(open(f))
    for x in d['parts']:
        for q in x['p']:
            if not q: continue
            L=q[2]
            for k,t in enumerate(L):
                if isinstance(t,str): continue
                e=E[t[1]]
                if e['p']>=1: continue
                sf=SEG.sub(r'\1',t[0]); au=any(m.group(2)==':' for m in SEG.finditer(t[0])); 
                forms=[z[0] for z in e['k']]+[z[0] for z in e['r']]
                w=next((z for z in forms if z[0]==sf[0]),forms[0])
                alt=[i for i in F.get(w,[]) if E[i]['p']>=2.5]
                if alt and not au: 
                    key=(w,e['r'][0][0],t[1],E[alt[0]]['r'][0][0]); c[key]+=1
                    if key not in eg: eg[key]=d['id']+':'+''.join(SEG.sub(r'\1',z if isinstance(z,str) else z[0]) for z in L[max(0,k-3):k])[-10:]+'【'+SEG.sub(r'\1（\3）',t[0])+'】'+''.join(SEG.sub(r'\1',z if isinstance(z,str) else z[0]) for z in L[k+1:k+4])[:10]
print(len(c),sum(c.values()))
for k,n in c.most_common(90): print(n,k[0],k[1],'↔',k[3],eg[k])
