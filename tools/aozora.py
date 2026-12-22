"""青空文庫テキスト（ルビ付き・Shift_JIS）を読み、段落ごとの [(文字列, ルビ or None)] に直す。"""
import re, unicodedata
RULE='-'*30
def gaiji(m):
    s=m.group(1)
    if '161-下-29' in s: return '鍤'
    k=re.search(r'第[3-4]水準(\d)-(\d+)-(\d+)',s) or re.search(r'(?:面区点番号)?(\d)-(\d+)-(\d+)',s)
    if k:
        p,ku,ten=map(int,k.groups()); b=bytes([0xA0+ku,0xA0+ten]); b=(b'\x8f' if p==2 else b'')+b
        try: return b.decode('euc_jis_2004')
        except Exception: pass
    k=re.search(r'U\+([0-9A-Fa-f]{4,5})',s)
    if k: return chr(int(k.group(1),16))
    k=re.search(r'「(.)」に代えて',s)
    return '〓'
def load(path):
    t=open(path,'rb').read().decode('cp932','replace').replace('\r\n','\n')
    head,_,rest=t.partition('\n\n'); h=[x.strip() for x in head.split('\n') if x.strip()]
    if RULE in t: 
        parts=re.split(r'-{30,}\n',t,maxsplit=2); body=parts[2] if len(parts)>2 else rest
    else: body=rest
    m=re.search(r'\n(底本：|底本の親本：)',body); foot=body[m.start():].strip() if m else ''; body=body[:m.start()] if m else body
    return h,body,foot
KAN=r'一-龯々〆仝〇ヶ㐀-䶵\uf900-\ufaff\U00020000-\U0002ffff※'
def runs(line):
    """ルビを割り当てる。《》の前：｜があればそこから、なければ直前の同種文字の連なり"""
    out=[]; buf=''; 
    i=0
    while i<len(line):
        c=line[i]
        if c=='《':
            j=line.find('》',i)
            if j<0: buf+=c; i+=1; continue
            rb=line[i+1:j]
            k=buf.rfind('｜')
            if k>=0: pre,base=buf[:k],buf[k+1:]
            else:
                m=re.search(f'[{KAN}]+$',buf) or re.search(r'[ァ-ヶー]+$',buf) or re.search(r'[A-Za-zＡ-Ｚａ-ｚ0-9０-９\'’\-\. ]+$',buf) or re.search(r'[ぁ-ゖー]+$',buf)
                s=m.start() if m else len(buf); pre,base=buf[:s],buf[s:]
            if pre: out.append((pre,None))
            if base: out.append((base,rb))
            buf=''; i=j+1
        else: buf+=c; i+=1
    buf=buf.replace('｜','')
    if buf: out.append((buf,None))
    return out
def paras(body):
    """[{'t':'p'|'h1'|'h2'|'h3'|'b','ind':字下げ,'runs':[...],'em':[傍点の語]}]"""
    body=body.replace('のつくり」、161-下-29］','］') if False else body
    while True:  # 入れ子の外字注記は内側から直す
        b2=re.sub(r'※［＃([^［］]*)］',gaiji,body)
        if b2==body: break
        body=b2
    out=[]; ind=0; blockind=0; box=None
    for raw in body.split('\n'):
        s=raw.rstrip('　 ')
        em=[]; h=None; cind=blockind
        for m in re.finditer(r'［＃([^］]*)］',s):
            a=m.group(1)
            k=re.match(r'「(.+?)」に(?:白ゴマ|丸|白丸|×)?傍(?:点|線)',a)
            if k: em.append(k.group(1))
            if '大見出し' in a: h='h1'
            elif '中見出し' in a: h='h2'
            elif '小見出し' in a: h='h3'
            z=lambda x:int(unicodedata.normalize('NFKC',x))
            k=re.match(r'(?:天から)?([０-９\d]+)字下げ$',a)
            if k: cind=z(k.group(1))
            k=re.match(r'ここから(?:改行天付き、折り返して)?([０-９\d]+)字下げ',a)
            if k: blockind=cind=z(k.group(1))
            if '字下げ終わり' in a: blockind=0
            if a.startswith('改ページ') or a.startswith('改丁'): pass
        fg=re.search(r'（(fig\d+_\d+)\.png',s)
        if fg: out.append({'t':'fig','src':fg.group(1)}); continue
        t=re.sub(r'［＃[^］]*］','',s)
        if not t.strip():
            if not re.search(r'［＃',s) and out and out[-1]['t']!='b': out.append({'t':'b'})
            continue
        out.append({'t':h or 'p','ind':cind,'runs':runs(t),**({'em':em} if em else {})})
    while out and out[-1]['t']=='b': out.pop()
    while out and out[0]['t']=='b': out.pop(0)
    return out
if __name__=='__main__':
    import sys
    h,b,f=load(sys.argv[1]); print(h); P=paras(b); print(len(P)); print(P[:4]); print(f[:600])
