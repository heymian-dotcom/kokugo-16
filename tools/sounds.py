"""粵音・韓音 → 日本漢音/呉音 的對應統計（由常用漢字表 2136 字自動計算） → data/sounds.json"""
import json,collections,re
K=[json.loads(l.rstrip(',\n')) for l in open('data/kanji.json') if l.startswith('[') and len(l)>5]
def fin(j): 
    j=re.sub(r'\d','',j); m=re.search(r'(ng|[ptkmn])$',j); return m.group(1) if m else '-'
def ini(j): return re.match(r'(gw|kw|ng|[bpmfdtnlgkhzcsjw])?',j).group(1) or '-'
def tail(y):
    y=re.sub(r'\*','',y)
    if len(y)>1 and y[-1] in 'フツチクキンウイ': return y[-1]
    return '-'
ROW={**{c:'ア' for c in 'アイウエオ'},**{c:'カ' for c in 'カキクケコ'},**{c:'ガ' for c in 'ガギグゲゴ'},**{c:'サ' for c in 'サシスセソ'},**{c:'ザ' for c in 'ザジズゼゾ'},**{c:'タ' for c in 'タチツテト'},**{c:'ダ' for c in 'ダヂヅデド'},**{c:'ナ' for c in 'ナニヌネノ'},**{c:'ハ' for c in 'ハヒフヘホ'},**{c:'バ' for c in 'バビブベボ'},**{c:'マ' for c in 'マミムメモ'},**{c:'ヤ' for c in 'ヤユヨ'},**{c:'ラ' for c in 'ラリルレロ'},**{c:'ワ' for c in 'ワ'}}
F=collections.defaultdict(collections.Counter); I=collections.defaultdict(collections.Counter); KF=collections.defaultdict(collections.Counter); ex=collections.defaultdict(list)
for r in K:
    k,on,jy,ko=r[0],[o for o in r[5] if '*' not in o],r[8],r[10]
    if not on or not jy: continue
    f=fin(jy[0]); t=tail(on[0]); F[f][t]+=1; ex[f,t].append((k,jy[0],on[0],ko[0] if ko else ''))
    I[ini(jy[0])][ROW.get(on[0][0],'?')]+=1; ex['i'+ini(jy[0]),ROW.get(on[0][0],'?')].append((k,jy[0],on[0],ko[0] if ko else ''))
    if ko:
        c=(ord(ko[0])-0xac00)%28; b={0:'-',1:'ㄱ',4:'ㄴ',8:'ㄹ',16:'ㅁ',17:'ㅂ',21:'ㅇ'}.get(c,'?'); KF[b][t]+=1
for n,D in(('粵尾',F),('韓尾',KF),('粵頭',I)):
    print(n)
    for f,c in sorted(D.items(),key=lambda x:-sum(x[1].values())): s=sum(c.values()); print(' ',f,s,[(a,round(b/s*100)) for a,b in c.most_common(5)])
out={'fin':{f:[sum(c.values()),[[a,b,[list(z) for z in ex[f,a][:6]]] for a,b in c.most_common(4)]] for f,c in F.items()},'ko':{f:[sum(c.values()),[[a,b] for a,b in c.most_common(4)]] for f,c in KF.items()},'ini':{f:[sum(c.values()),[[a,b,[list(z) for z in ex['i'+f,a][:5]]] for a,b in c.most_common(4)]] for f,c in I.items()}}
json.dump(out,open('data/sounds.json','w'),ensure_ascii=False,separators=(',',':'))
