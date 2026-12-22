"""青空文庫 → data/texts/<id>.json（長いものは <id>.2.json …）。語彙表は data 内に持つ"""
import json,os,re,sys,collections,aozora,link,jm,numread
from texts_spec import T
from multiprocessing import Pool
import os; SRC=os.environ.get('KOKUGO_SRC',os.path.join(os.path.dirname(os.path.abspath(__file__)),'.src'))
S=SRC+'/aozora/cards/'; R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZEN=str.maketrans('一二三四五六七八九','123456789')
FIX=json.load(open(R+'/raw/yomi_fix.json')) if os.path.exists(R+'/raw/yomi_fix.json') else {}
def refix(id,runs):
    """人手核對過的讀音：[[前後文, 字, 讀音]…]，把讀音寫回原文當成ルビ"""
    L=FIX.get(id)
    if not L: return runs
    text=''.join(t for t,_ in runs); sp=[]; p=0
    for t,r in runs: sp.append([p,p+len(t),r]); p+=len(t)
    for ctx,o,w,y in L:
        i=text.find(ctx)
        while i>=0 and o>=0:
            a,b=i+o,i+o+len(w); n=[]
            for x,z,r in sp:
                if z<=a or x>=b: n.append([x,z,r]); continue
                if r: 
                    if x<a or z>b: n=None; break
                    continue
                if x<a: n.append([x,a,None])
                if z>b: n.append([b,z,None])
            if n is not None: n.append([a,b,'~'+y]); n.sort(); sp=n
            i=text.find(ctx,i+1)
    return [(text[a:b],r) for a,b,r in sp]
KJ='一-龯々〆仝㐀-䶵'
ISO={'今':'いま','米':'こめ','仏':'ほとけ','露':'つゆ','眼':'め','日':'ひ','人':'ひと'}
FAM=[('石炭袋','せきたんぶくろ'),('相合傘','あいあいがさ'),('情容赦','なさけようしゃ'),('冷い','つめたい'),('冷く','つめたく'),('身を粉に','みをこに'),('床うつり','とこうつり'),('三昧境','さんまいきょう'),('特操','とくそう'),('花顔','かがん'),('何時か','いつか'),('何時も','いつも'),('何時まで','いつまで'),('何時ぞや','いつぞや'),('何時の間','いつのま'),('難有','ありがた'),('安得烈','アンドレ'),('前房','ぜんぼう'),('玉容','ぎょくよう'),('琴女','ことじょ'),('照女','てるじょ'),('一と口','ひとくち'),('一と晩','ひとばん'),('一と月','ひとつき'),('一と通り','ひととおり'),('大分','だいぶ'),('何にも','なんにも'),('確に','たしかに'),('確な','たしかな'),('漸く','ようやく'),('お日さま','おひさま'),('お日様','おひさま'),('まっ四角','まっしかく'),('言う','いう'),('春琴','しゅんきん'),('佐助','さすけ'),('正四郎','せいしろう'),('お母さん','おかあさん'),('お母さま','おかあさま'),('お母様','おかあさま'),('母さん','かあさん'),('お父さん','おとうさん'),('お父さま','おとうさま'),('お父様','おとうさま'),('父さん','とうさん'),('お姉さん','おねえさん'),('お姉さま','おねえさま'),('お姉様','おねえさま'),('姉さん','ねえさん'),('お兄さん','おにいさん'),('お兄さま','おにいさま'),('兄さん','にいさん'),('いつの間にか','いつのまにか'),('何時の間にか','いつのまにか')]
def learn(P):
    """作者のルビは初出だけに付くことが多い。同じ語の二回目以後にも同じ読みを使う"""
    c=collections.defaultdict(collections.Counter)
    for p in P:
        if p['t'] not in('b','fig'):
            for t,r in p['runs']:
                if r and re.fullmatch('['+KJ+']+',t): c[t][r]+=1
    d={k:v.most_common(1)[0][0] for k,v in c.items() if len(k)>1 and len(v)==1}
    w=c.get('私'); d['私']=w.most_common(1)[0][0] if w and re.match('わたくし|わたし|あたし|わし',w.most_common(1)[0][0]) else 'わたし'
    return d
NANI=re.compile('何(?=[をがかもはにより、。」？?…―やし]|$)'); NAN=re.compile('何(?=[とでのだぞらっ])')
def spread(runs,d):
    text=''.join(t for t,_ in runs); busy=[False]*len(text); p=0
    for t,r in runs:
        if r: busy[p:p+len(t)]=[True]*len(t)
        p+=len(t)
    add=[]
    def put(a,b,y):
        if not any(busy[a:b]): add.append((a,b,'~'+y)); busy[a:b]=[True]*(b-a)
    for w,y in FAM:
        for m in re.finditer(w+('(?![県市])' if w=='大分' else ''),text):
            q=m.start()
            for t,r in link.align(w,y):
                if r and not any(busy[q:q+len(t)]): put(q,q+len(t),r)
                q+=len(t)
    for a,b,y in numread.find(text): put(a,b,y)
    for m in re.finditer('(?<=[一二三四五六七八九十百千万円本人年分間日])位(?![置牌階地相])',text):
        if '第' not in text[max(0,m.start()-4):m.start()]: put(m.start(),m.end(),'くらい')
    ks=re.compile('['+KJ+']+')
    for m in ks.finditer(text):
        w=m.group(); a=m.start()
        if w in d: put(a,m.end(),d[w])
        elif w[0]=='私' and w[1:] in('達','等','共'): put(a,a+1,d['私'])
        elif w in ISO and text[max(0,a-1):a] not in ('、','つ'): put(a,a+1,ISO[w])
        elif w=='何':
            if NANI.match(text,a): put(a,a+1,'なに')
            elif NAN.match(text,a): put(a,a+1,'なん')
            elif text[a+1:a+2]=='ん': put(a,a+1,'な')
    if not add: return runs
    cut=[]; p=0
    for t,r in runs: cut.append((p,p+len(t),r)); p+=len(t)
    for a,b,y in add:
        n=[]
        for x,z,r in cut:
            if r or z<=a or x>=b: n.append((x,z,r)); continue
            if x<a: n.append((x,a,None))
            if z>b: n.append((b,z,None))
        n.append((a,b,y)); n.sort(); cut=n
    return [(text[a:b],r) for a,b,r in cut]
OLDT={'fugaku','maihime','jigoku','ramune','denden'}
# 青空文庫で画像になっている表
FIG={'fig56646_01':['t',0,[],['刺戟語','蕗屋の反応語','秒','斎藤の反応語','秒'],[r.split(',') for r in '頭,毛,0.9,尾,1.2;緑,青,0.7,青,1.1;水,湯,0.9,魚,1.3;歌う,唱歌,1.1,女,1.5;長い,短い,1.0,紐,1.2;○殺す,ナイフ,0.8,犯罪,3.1;舟,川,0.9,水,2.2;窓,戸,0.8,ガラス,1.5;料理,洋食,1.0,さしみ,1.3;○金,紙幣,0.7,鉄,3.5;冷い,水,1.1,冬,2.3;病気,風邪,1.6,肺病,1.6;針,糸,1.0,糸,1.2;○松,植木,0.8,木,2.3;山,高い,0.9,川,1.4;○血,流れる,1.0,赤い,3.9;新しい,古い,0.8,着物,2.1;嫌い,蜘蛛,1.2,病気,1.1;○植木鉢,松,0.6,花,6.2;鳥,飛ぶ,0.9,カナリヤ,3.6;本,丸善,1.0,丸善,1.3;○油紙,隠す,0.8,小包,4.0;友人,斎藤,1.1,話す,1.8;純粋,理性,1.2,言葉,1.7;箱,本箱,1.0,人形,1.2;○犯罪,人殺し,0.7,警察,3.7;満足,完成,0.8,家庭,2.0;女,政治,1.0,妹,1.3;絵,屏風,0.9,景色,1.3;○盗む,金,0.7,馬,4.1'.split(';')]],'fig56647_01':['i',0,[],'img/nisen-code.png','暗号を解いた結果の表。上段が原文の南無阿弥陀仏、中段が点字、下段が翻訳。']}
def path(k): a,f=k.split('/'); return f'{S}{a}/files/{f}/{f}.txt'
def seg_mark(seg):
    """[(字,ルビ,作者)] → {字:ルビ}=作者 / {字;ルビ}=自動"""
    return ''.join(s if not r else '{'+s+(':' if z else ';')+r+'}' for s,r,z in seg)
def extra(f):
    """raw/extra/*.txt：## 題、{漢字:かんじ}"""
    P=[]
    for l in open(f'{R}/raw/extra/{f}.txt',encoding='utf-8').read().split('\n'):
        if not l.strip(): 
            if P and P[-1]['t']!='b': P.append({'t':'b'})
            continue
        h=l.startswith('## '); l=l[3:] if h else l; r=[]; i=0
        for m in re.finditer(r'\{([^{}:]+):([^{}]+)\}',l):
            if m.start()>i: r.append((l[i:m.start()],None))
            r.append((m.group(1),m.group(2))); i=m.end()
        if i<len(l): r.append((l[i:],None))
        P.append({'t':'h1' if h else 'p','ind':0,'runs':r})
    return P
def cut(P,id):
    if id=='inaba':
        i=next(i for i,p in enumerate(P) if p['t']!='b' and 'うさぎ' in ''.join(x for x,_ in p['runs']))
        return P[max(0,i-6):i+17]
    return P
def one(id):
    f,g,*x=T[id]
    if f.startswith('EXTRA/'): head,foot,P=['文体練習 六つの短編','（練習用の書き下ろし）'],'',extra(f[6:])
    else: head,body,foot=aozora.load(path(f)); P=aozora.paras(body)
    P=cut(P,id); D=learn(P); link.OLD=id in OLDT; out=[]; ids=collections.OrderedDict(); n=0; kan=set(); parts=[]; cur=[]; size=0; title=None; plain=[]
    def flush():
        nonlocal cur,size
        if cur: parts.append({'t':title or '','p':cur}); cur=[]; size=0
    for p in P:
        if p['t']=='fig':
            if p['src'] in FIG: cur.append(FIG[p['src']])
            continue
        if p['t']=='b':
            if cur: cur.append(0)
            plain.append(''); continue
        if ''.join(t for t,_ in p['runs']).strip('　 ') in('上','中','下'): p['runs']=[(''.join(t for t,_ in p['runs']).strip('　 '),{'上':'じょう','中':'ちゅう','下':'げ'}[''.join(t for t,_ in p['runs']).strip('　 ')])]
        W=link.words(spread(refix(id,p['runs']),D)); txt=''.join(w[0] for w in W); plain.append(('## ' if p['t']!='p' else '')+txt); n+=len(txt); kan|=set(re.findall(r'[一-龯㐀-䶵豈-頻]',txt))
        if p['t'] in('h1','h2') or (re.fullmatch(r'[\s　]*[（(]?[一二三四五六七八九十]{1,4}[）)]?[\s　]*',txt)) :
            if size>9000 or (p['t'] in('h1','h2') and (size>5000 or f.startswith('EXTRA/') and size>1000)): flush(); title=txt.strip()
            elif not cur: title=txt.strip()
        toks=[]
        for s,seg,i,pos in W:
            m=seg_mark(seg)
            if i:
                if i not in ids: ids[i]=0
                ids[i]+=1; toks.append([m,i])
            else: toks.append(m)
        # つづく地の文字列はまとめる
        t2=[]
        for t in toks:
            if isinstance(t,str) and t2 and isinstance(t2[-1],str): t2[-1]+=t
            else: t2.append(t)
        k={'p':'','h1':'h','h2':'h','h3':'h'}[p['t']] if not re.fullmatch(r'[\s　]*[（(]?[一二三四五六七八九十]{1,4}[）)]?[\s　]*',txt) else 'h'
        cur.append([k,p.get('ind',0),t2]+([p['em']] if p.get('em') else [])); size+=len(txt)
        if size>13000: flush(); title=None
    flush()
    return id,head,foot,g,n,parts,list(ids.items()),sorted(kan),plain
if __name__=='__main__':
    want=sys.argv[1:] or list(T); E,_=jm.get(); os.makedirs(R+'/data/texts',exist_ok=True); os.makedirs(R+'/raw/plain',exist_ok=True)
    with Pool(4) as p: res=p.map(one,want,chunksize=1)
    allv=collections.Counter(); kan=set()
    for id,head,foot,g,n,parts,ids,k,plain in res:
        open(f'{R}/raw/plain/{id}.txt','w').write('\n'.join(plain)); kan|=set(k)
        base=re.sub(r'\s+',' ',re.search(r'底本：(.*?)(?:\n[^　\s]|$)',foot,re.S).group(1)) if '底本：' in foot else ''
        who=[x for x in foot.split('\n') if x.startswith(('入力：','校正：'))]
        a,f=T[id][0].split('/'); card=f"https://www.aozora.gr.jp/cards/{a}/card{f.split('_')[0]}.html" if a!='EXTRA' else ''
        json.dump({'id':id,'title':head[0],'author':head[-1],'head':head,'g':g,'n':n,'base':base[:120],'by':' '.join(who)[:80],'card':card,'parts':parts,'ids':ids},open(f'{R}/tools/.cache/t_{id}.json','w'),ensure_ascii=False)
        for i,c in ids: allv[i]+=c
        print(id,head[0],head[-1],n,'字',len(parts),'部',[ (x['t'],sum(len(''.join(t if isinstance(t,str) else t[0] for t in q[2])) for q in x['p'] if q)) for x in parts][:4],len(ids),'語')
    if not sys.argv[1:]:
        json.dump(sorted(kan),open(R+'/tools/.cache/textkanji.json','w'),ensure_ascii=False)
        json.dump(allv.most_common(),open(R+'/tools/.cache/vocab.json','w')); print(len(allv),'語',len(kan),'字')
