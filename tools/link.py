"""段落 → 語の列。UniDic で切り、JMdict に載っている複合語へまとめ、読みは作者のルビを優先する。"""
import fugashi,re,jm,functools,os
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
DIC=SRC+'/uni/unidic-lite-1.0.8/unidic_lite/dicdir'
_t=None
def tagger():
    global _t
    if _t is None: _t=fugashi.Tagger(f'-d {DIC} -r /dev/null')
    return _t
E_,F_=None,None
def JM():
    global E_,F_
    if E_ is None: E_,F_=jm.get()
    return E_,F_
hira=lambda s:''.join(chr(ord(c)-0x60) if 'ァ'<=c<='ヶ' else c for c in s)
KJ=r'[一-龯々〆仝㐀-䶵豈-頻]'
isk=lambda s:bool(re.search(KJ,s))
norm=lambda s:hira(s).replace('ー','').replace('づ','ず').replace('ぢ','じ')
def align(sf,rd):
    """表記と読みを合わせて [(部分, ルビ or None)]"""
    if not isk(sf) or not rd or rd=='*': return [(sf,None)]
    parts=[p for p in re.split(f'({KJ}+)',sf) if p]
    pat='^'+''.join('(.+?)' if isk(p) else '('+''.join(f'[{re.escape(c)}{re.escape(x)}]' if (x:={'は':'わ','へ':'え','を':'お','つ':'っ','ひ':'い','ふ':'う','ほ':'お','ゐ':'い','ゑ':'え','ぢ':'じ','づ':'ず'}.get(hira(c)))else re.escape(hira(c)) for c in p)+')' for p in parts)+'$'
    m=re.match(pat,rd)
    if not m: return [(sf,rd)]
    return [(p,m.group(i+1) if isk(p) else None) for i,p in enumerate(parts)]
CONTENT={'名詞','動詞','形容詞','形状詞','副詞','連体詞','感動詞','接続詞','代名詞','接頭辞','接尾辞'}
VPOS={'動詞':('五','一','カ変','サ変','四','二','ラ変','ナ変','する'),'形容詞':('イ形','ク活用','シク活用')}
@functools.lru_cache(None)
def find(form,read,pos='',lemma=''):
    """JMdict の見出し。読みが分かればそれで絞る。返り値 id か 0"""
    E,F=JM(); c=F.get(form,())
    if not c: return 0
    r=norm(read) if read else ''; best=None
    for i in c:
        e=E[i]; s=0
        kf=[k for k in e['k'] if k[0]==form]; rf=[x for x in e['r'] if x[0]==form]
        if r:
            hit=[x for x in e['r'] if norm(x[0])==r]
            if not hit: continue
            if hit[0][2] and kf and form not in hit[0][2]: continue
            s+=hit[0][1]
        if kf: s+=kf[0][1]+1
        elif rf:
            s+=rf[0][1]
            if e['k'] and 'uk' not in e['s'][0]['m']: s-=1.5
        p=e['s'][0]['p']; allp={x for q in e['s'] for x in q['p']}
        if pos in VPOS: s+=2 if any(x in allp for x in VPOS[pos]) else -4
        elif pos=='名詞': s+=1 if '名' in allp or 'する' in allp or 'ナ形' in allp or '助数' in allp else -1.5
        elif pos=='副詞': s+=1.5 if '副' in allp or '副ト' in allp else -.5
        elif pos=='接続詞': s+=1.5 if '接' in allp else -.5
        elif pos=='連体詞': s+=1.5 if '連体' in allp else -.5
        elif pos=='代名詞': s+=1.5 if '代' in allp else -.5
        elif pos=='接尾辞': s+=1.5 if '接尾' in allp or '助数' in allp else -.5
        elif pos=='接頭辞': s+=1.5 if '接頭' in allp else -.5
        elif pos in('助詞','助動詞'): s+=2 if '助' in allp or '助動' in allp or 'だ' in allp else -3
        if lemma and lemma!=form and any(k[0]==lemma for k in e['k']+e['r']): s+=3
        if best is None or s>best[0]: best=(s,i)
    return best[1] if best else 0
import json as _j
_T=_j.load(open(os.path.dirname(os.path.abspath(__file__))+'/.cache/trad.json'))
# 旧字体 → 新字体（切り分けのためだけに使う。表示は原文のまま）
NEW=str.maketrans({**{v:k for k,v in _T.items() if v!=k and k not in '欠予余弁糸虫缶芸'},'餘':'余','豫':'予','藝':'芸','缺':'欠','躰':'体','軀':'体','躯':'体','體':'体','絲':'糸','蟲':'虫','嶽':'岳','峯':'峰','羣':'群','効':'効','效':'効','竈':'竈','廻':'廻'})
OLD=False  # 旧仮名の作品を処理するときに True
def modern(s):
    """歴史的仮名遣い → 現代仮名遣い。切り分けのためだけに使うので、字数が変わらない置き換えだけを行う"""
    k='一-龯々'
    s=s.replace('ゐ','い').replace('ゑ','え')
    s=re.sub(r'(?<=[ぁ-ゖ一-龯])つ(?=[たてとちぱぽぺぴこくきさし])(?<!ひとつ)(?<!ふたつ)(?<!ずつ)(?<!いつ)(?<!づつ)','っ',s)
    s=re.sub('(?<=[だなからたしいまで])らう','ろう',s) if 0 else s.replace('だらう','だろう').replace('ならう','ならう').replace('たらう','たろう')
    s=re.sub('やう(?=[なにだでと、。も])','よう',s); s=re.sub('(?<![ぁ-ゖ])さう','そう',s); s=re.sub('さう(?=[なにだでいしかも])','そう',s); s=re.sub('(?<![ぁ-ゖ])かう(?=[いしな])','こう',s)
    s=re.sub(f'(?<=[{k}])ひ(?=[、。またつなてがをにもはとしだ])','い',s); s=re.sub(f'(?<=[{k}])ふ(?=[、。とのがにをかもよやほこ人事時])','う',s); s=re.sub(f'(?<=[{k}])へ(?=[ばるたてなずらど])','え',s); s=re.sub(f'(?<=[{k}])は(?=[なずれせんぬ])','わ',s)
    for a,b in [('いふ','いう'),('いひ','いい'),('いへ','いえ'),('いは','いわ') if 0 else ('をり','おり'),('をる','おる'),('をかし','おかし'),('かへ','かえ'),('かひ','かい'),('まへ','まえ'),('たへ','たえ'),('しまふ','しまう'),('しまひ','しまい'),('ちがひ','ちがい'),('ちがふ','ちがう'),('もらふ','もらう'),('もらひ','もらい'),('あふ','あう'),('むかふ','むかう'),('ほほゑ','ほほえ'),('ゆゑ','ゆえ'),('はふ','はう') if 0 else ('とほ','とお'),('おほ','おお'),('こほ','こお'),('なほ','なお'),('かほ','かお'),('あを','あお'),('まをし','もうし') if 0 else ('ぢ','じ'),('さへ','さえ'),('うへ','うえ'),('いへ','いえ')]: s=s.replace(a,b)
    return s
def lem(f): return (f.lemma or '').split('-')[0]
def words(runs,ruby_override=None):
    """runs=[(text,ruby)] → [(surface,[(part,ruby,作者ルビか)],id,pos)]"""
    text=''.join(t for t,_ in runs); spans=[]; p=0
    for t,r in runs:
        if r: spans.append((p,p+len(t),r))
        p+=len(t)
    toks=[]; p=0
    # 片仮名書きの文（雨ニモマケズ など）は平仮名に直してから切る
    kt=len(re.findall('[ァ-ヶ]',text)); kh=len(re.findall('[ぁ-ゖ]',text)); src=text
    if kt>=3 and kh==0 and isk(text): src=hira(text.replace('ヽ','こ' if 0 else 'ヽ'))
    src=src.translate(NEW)
    if OLD: src=modern(src)
    for m in tagger()(src):
        ws=len(m.white_space); p+=ws
        if ws: toks.append(dict(s=text[p-ws:p],a=p-ws,b=p,f=None))
        toks.append(dict(s=text[p:p+len(m.surface)],a=p,b=p+len(m.surface),f=m.feature)); p+=len(m.surface)
    # ルビの途中で切れた語はまとめる
    i=0
    while i<len(toks)-1:
        a=toks[i]
        if any(x<a['b']<y for x,y,_ in spans):
            b=toks.pop(i+1); a['s']+=b['s']; a['b']=b['b']; a['mix']=True
            if b['f'] is not None: a['f2']=b['f']
        else: i+=1
    def segs(a,b,f,sf):
        inr=[x for x in spans if x[0]>=a and x[1]<=b]
        rd=hira(f.kana) if f is not None and f.kana and f.kana!='*' else ''
        if not inr: return [(s,r,0) for s,r in align(sf,rd)]
        out=[]; q=a
        # ルビのない漢字が残るときは全体の読みから割り出す
        rest=[text[x:y] for x,y in zip([a]+[z[1] for z in inr],[z[0] for z in inr]+[b])]
        for (x,y,r) in inr:
            if q<x: out+=mid(text[q:x])
            out.append((text[x:y],r.lstrip('~'),0 if r[0]=='~' else 1)); q=y
        if q<b: out+=mid(text[q:b])
        return out
    def mid(s):
        o=[]
        for m in tagger()(s):
            k=m.feature.kana; o+=[(x,y,0) for x,y in align(m.surface,hira(k) if k and k!='*' else '')]
        return o or [(s,None,0)]
    U=[]
    for t in toks:
        f=t['f']; t['seg']=segs(t['a'],t['b'],f,t['s']); t['rd']=''.join(hira(r) if r else hira(x) for x,r,_ in t['seg']); t['aut']=any(z for _,_,z in t['seg'])
        U.append(t)
    out=[]; i=0
    def base(t):
        """活用語の終止形（表記, 読み）"""
        f=t.get('f2') or t['f']
        if f is None or not f.orthBase or f.orthBase=='*': return t['s'],t['rd']
        if t.get('mix') and t.get('f2') is None: return t['s'],t['rd']
        o,k=f.orthBase,hira(f.kanaBase or '')
        if t['s']==o: return o,t['rd']
        n=0
        while n<min(len(t['s']),len(o)) and t['s'][n]==o[n]: n+=1
        tail=o[n:]; cut=len(t['s'])-n
        if t.get('mix'): 
            ff=t['f2']; return t['s'][:len(t['s'])-len(ff_s(ff,t))]+ff.orthBase, t['rd'][:len(t['rd'])-len(ff_s(ff,t))]+ff.orthBase
        r=t['rd'][:len(t['rd'])-cut]+hira(tail) if cut>=0 and not isk(tail) and not isk(t['s'][n:]) else k
        if t['aut']: return o,r
        return o,(k if k else r)
    def ff_s(ff,t): return ff.orth if ff.orth and ff.orth!='*' and t['s'].endswith(ff.orth) else ''
    while i<len(U):
        t=U[i]; f=t['f']
        if f is None or f.pos1 in('補助記号','空白','記号'):
            out.append((t['s'],t['seg'],0,'')); i+=1; continue
        best=None
        for n in range(min(6,len(U)-i),1,-1):
            g=U[i:i+n]
            if any(x['f'] is None or x['f'].pos1 in('補助記号','空白') for x in g): continue
            if f.pos1 in('助詞','助動詞') : break
            l=g[-1]; lp=l['f'].pos1
            sf=''.join(x['s'] for x in g[:-1]); rd=''.join(x['rd'] for x in g[:-1]); bo,br=base(l)
            for form,read in {(sf+bo,rd+br),(sf+l['s'],rd+l['rd'])}:
                if len(form)<2: continue
                # かなだけのつながりは慣用のものに限る
                id=find(form,read,'' )
                if id:
                    e=JM()[0][id]; kana=not isk(form)
                    if kana:
                        q={x for z in e['s'] for x in z['p']}
                        if not q&{'副','接','句','感','連体','副ト'} or f.pos1 in('助詞','助動詞') or n>4: continue
                        if e['p']<1 and '句' not in q and f.pos1!='副詞': continue
                        if f.pos1=='動詞' and not(q&{'句','接','副'} and e['p']>=1 and form in[x[0] for x in e['r']] and 'uk' in e['s'][0]['m']+(['uk'] if not e['k'] else [])): continue
                    best=(n,id); break
            if best: break
        if best:
            n,id=best; g=U[i:i+n]; seg=[s for x in g for s in x['seg']]; seg2=[]
            for s in seg:
                if seg2 and s[1] is None and seg2[-1][1] is None: seg2[-1]=(seg2[-1][0]+s[0],None,0)
                else: seg2.append(s)
            out.append((''.join(x['s'] for x in g),seg2,id,g[-1]['f'].pos1)); i+=n; continue
        o,r=base(t); id=0; p1=f.pos1
        if p1 in CONTENT:
            L0=lem(f); id=find(o,r,p1,L0) or find(t['s'],t['rd'],p1,L0)
            if not id and not t['aut']:
                L=lem(f); id=find(L,hira(f.lForm or ''),p1) if f.lForm else 0
            if not id: id=find(o,'',p1) if isk(o) and not t['aut'] else 0
            if not id and f.lForm: id=find(lem(f),hira(f.lForm),p1)
        if t['s']=='にしん' and out and out[-1][0].endswith('ほんとう'): id=0  # ほんとうに・しんから
        out.append((t['s'],t['seg'],id,p1)); i+=1
    return out
if __name__=='__main__':
    import sys,aozora
    h,b,_=aozora.load(sys.argv[1])
    E,F=JM(); miss=[]
    n=0
    for p in aozora.paras(b)[:int(sys.argv[2])]:
        if p['t']=='b': continue
        for s,seg,id,pos in words(p['runs']):
            n+=1
            if id: 
                e=E[id]; print(s,'|'.join(f"{a}({r}{'!' if z else ''})" if r else a for a,r,z in seg),'→',(e['k'] or e['r'])[0][0],e['r'][0][0],e['s'][0]['g'][0][:24],sep=' ',end=' ／ ')
            elif pos in CONTENT: miss.append(s+':'+pos)
        print()
    print('MISS',len(miss),n,miss[:80])
