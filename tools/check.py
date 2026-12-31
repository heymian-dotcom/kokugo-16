"""python3 check.py [id …]：檢查 raw/units、raw/years、raw/exams 的格式"""
import json,sys,os,re,glob
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0,R+'/tools')
from course_spec import UNITS
S={u['id']:u for u in UNITS}
# 簡體字（只列日文新字體不會用到的）
SIMP=set('们这说时间动书长门问东车马鸟鱼龙风云电话语课读写让认识见观觉现视听节华单为义乐习乡买卖产亲众优伤传价体债倾偿儿兴养农冲决况冻净减凤击则刚创别剧劳势区协厂历压厌县叁双发变叹吗启员响哑唤团园围圆场坏块坚坛坝坟坠垄垒声壳处备够头夹夺奋奖妆妇妈娱孙宁宝实宠审宪宽宾对寻导将尔尘尝层属岁岂岗岛岭币师帐带帮庄庆库应庙废开异弃张弥弯弹强归录彻径忆忧怀态总恋恶惊惧惨惯愿戏战户扑执扩扫扬扰抚抛抢护报担拟拥择挂挡挤挥损换据掷揽搁摄摆摇撑敌数斋断无旧显晓暂术机杀杂权条来杨极构枪枫柜标栈栋栏树样桥检欢欧残毁毕毙气汇汉汤沟没沪泪泽洁浅浆测济浓涛润涨渐渔湾湿满滚灭灯灵灾炉点炼烂烛烟烦烧热爱爷牵犹狱猎猪猫献环玛玺电画畅疗疯痒监盖盘着矫矿码砖础硕确碍礼祸离种积称稳穷窃窑竖竞笔签简粮纠红约级纪纯纲纳纵纸纹线练组细织终经结绕绘给络绝统继续维综绿缓编缘缩网罗罚罢羡职联聪肃肠肤肿胀胜脉脏脑脚脱脸腊舰舱艰艳艺苏苹荐荡荣药莲获营萧蓝虑虽虾蚀蛮补衬袄装见规览触誉订讨训议讯记讲讳许论设访证评诉词译试诗诚诞询详诬误说请诸诺谁调谅谈谊谋谎谓谢谣谨谱贝负贡财责贤败账货质贪贫购贯贴贵费贺贼资赋赌赏赐赔赖赚赛赞赠赵趋跃践踪车轨轩转轮软轰轻载较辅辆辈辉输辞边辽达迁过运还进远违连迟适选递逻遗邓邮邻郑酱释钟钢钱铁铃铜银铺销锁锋错锦键锻镇镜闪闭闯闲闷闹闻阁阅阔队阳阴阵阶际陆陈险随隐难雾静韩页顶项顺须顾顿预领颇频颗题颜额飞饥饭饮饰饱饿馆驱驶驻驾骂骄验骑骗骤鲁鲜鸡鸣鸿齐齿龄')
JPOK=set('来点画当会国学体声実宝対帯師両党県栄円図団壱処変双条単厳巣為点献献参関争売読続絵経総緑録乱労効励医号真着状装観覚触説訳誉謡豊賛転軽辞遅随隠険霊静顕飲余価仮伝併倹児写剣剤勧勲圏囲塁塩堕壊壌奥奨嬢寛専将尽届属岳峡巌巻広庁廃弁弐弾当径従徳応恋恵悪悩惨慎懐戦戯払抜択担拝拠拡挙挿捜掲揺摂撃擁敏数斉斎断旧昼晩暁暦曽朗枢査栈栓桜桟検楼楽概様権横欄欧欠歓歩歯歴残殴殺殻毎気沢浄浅浜海涙渇済渉渋渓温湾湿満滝滞漢潜瀬灯炉焼煮犠猟献獣瑠瓶産畳痴発盗県真砕磁礼祉祖祝神祥禅禍福秘称稲穂穏穀突窃竜粋粛糸紀経継続総緒縁縄縦繁繊署聴胆脳臓臭興艶芸茎荘著蔵薫薬虚虫蚕蛍蛮衛褐褒襲覇覧訳証詳誠諸謁謹譲賓賔贈践輸込辺逓逸遥郎郷都酔醸釈鉄鉱銭鋳錬録鎮関閲闘陥隆隣難雑霊響頬頼顔駅駆騒験髄髪鶏麦黄黒黙点齢')
SIMP-=set('庄猫机云据'); SIMP-=JPOK; SIMP-=set('着双没区号当会来国学体声点画气热与旧礼')
ERR=[]; WARN=[]
def E(f,m): ERR.append(f'{f}: {m}')
def Wn(f,m): WARN.append(f'{f}: {m}')
HK=re.compile(r'^[ぁ-ゖー・／/、\s]+$')
def kana_ok(s): return bool(HK.match(s))
def simp(f,path,s):
    b=[c for c in s if c in SIMP]
    if b: E(f,f'{path} 有簡體字 {"".join(sorted(set(b)))[:20]}')
def walk(f,o,path=''):
    if isinstance(o,dict):
        for k,v in o.items(): walk(f,v,path+'.'+k)
    elif isinstance(o,list):
        for i,v in enumerate(o): walk(f,v,f'{path}[{i}]')
    elif isinstance(o,str):
        k=re.sub(r'\[\d+\]','',path).split('.')[-1]
        if k in('zh','z','e','ex','n','b','lead','points','plot','style','next','taskZh','modelZh','plan','pt','s') : simp(f,path,o)
        if '{' in o and k not in('ja','passage','p') : E(f,f'{path} 不應有 {{}} 注音標記')
        if '�' in o: E(f,path+' 亂碼')
        if re.search('[\U0001F300-\U0001FAFF]',o): E(f,path+' 有 emoji')
def need(f,o,ks):
    for k in ks:
        if not o.get(k): E(f,'缺 '+k)
def ruby(f,path,s):
    t=re.sub(r'\{([^{}:]+):([^{}:]+)\}',lambda m:'' if re.fullmatch(r'[ぁ-ゖァ-ヺー゛゜ゝゞ・ 　]+',m.group(2)) else (E(f,f'{path} 注音不是假名：{m.group(0)}') or ''),s)
    if '{' in t or '}' in t: E(f,f'{path} 注音標記不成對：{s[:40]}')
def test(f,T,total=100,path='test',lo=8):
    if not isinstance(T,list) or len(T)<lo: E(f,f'{path} 題目少於 {lo}'); return
    if total and sum(q.get('p',0) for q in T)!=total: E(f,f'{path} 總分是 {sum(q.get("p",0) for q in T)}，應為 {total}')
    idx=[]
    for i,q in enumerate(T):
        p=f'{path}[{i}]'; k=q.get('k')
        if k not in('mc','kana','kanji','text'): E(f,p+' k 不對'); continue
        need(f,q,['q','ex','p','v'])
        if q.get('v') not in('知','思'): E(f,p+' v 應為 知 或 思')
        if k=='mc':
            o=q.get('opts',[])
            if len(o)<3 or len(set(o))!=len(o): E(f,p+' 選項太少或重複')
            if not isinstance(q.get('a'),int) or not 0<=q['a']<len(o): E(f,p+' a 不是有效索引')
            else: idx.append(q['a'])
        elif k=='kana':
            if not kana_ok(str(q.get('a',''))): E(f,p+' 答案應為平假名')
        elif k=='kanji':
            if not re.search('[一-龯々]',str(q.get('a',''))): E(f,p+' 答案應含漢字')
        else:
            need(f,q,['a','pt'])
    if len(idx)>=4 and len(set(idx))<3: E(f,f'{path} 正確選項位置太集中 {idx}')
    if {q.get('v') for q in T}!={'知','思'}: Wn(f,path+' 應同時有 知 和 思')
def unit(id):
    f=f'units/{id}'; p=f'{R}/raw/units/{id}.json'
    if id not in S: E(f,'不在課程表'); return
    if not os.path.exists(p): E(f,'檔案不存在'); return
    try: o=json.load(open(p,encoding='utf-8'))
    except Exception as x: E(f,f'JSON 錯誤 {x}'); return
    s=S[id]; m=s['mode']; walk(f,o)
    if o.get('id')!=id: E(f,'id 不符')
    need(f,o,['lead','meate','hours','points','flow','board','notes','test','home']+(['qs'] if m!='write' else [])+['words'])
    for q in o.get('qs',[]) : need(f,q,['q','z','a','e','lv'])
    for x in o.get('flow',[]): need(f,x,['t','ja','zh'])
    b=o.get('board',{}); need(f,b,['title','cols','sum'])
    for c in b.get('cols',[]):
        need(f,c,['h','items'])
        for i in c.get('items',[]):
            if len(i)>30: E(f,f'板書太長（{len(i)}字）：{i}')
    if len(b.get('cols',[])) not in(2,3,4): E(f,'板書 cols 應為 2–4')
    src=''
    if m=='full' and os.path.exists(f"{R}/raw/plain/{s['text']}.txt"): src=open(f"{R}/raw/plain/{s['text']}.txt",encoding='utf-8').read()
    if m=='koten': src=''.join(re.sub(r'\{([^:{}]+):[^{}]+\}',r'\1',l) for t in o.get('text',[]) for l in t.get('ja',[]))+''.join(t.get('kanbun','') for t in o.get('text',[]))
    W=o.get('words',[])
    if len(W)<(6 if m=='write' else 8): E(f,f'words 只有 {len(W)} 個')
    for w in W:
        need(f,w,['w','r','zh','en'])
        if w.get('r') and not re.fullmatch(r'[ぁ-ゖァ-ヺー・〜～\s]+',w['r']): E(f,f"words {w.get('w')} 讀音不是假名")
        if src and w.get('w'):
            x=re.sub(r'[〜～…（）()]','',w['w']); k=re.sub(r'[ぁ-ゖ]+$','',x) or x[:max(2,len(x)-1)]
            if k not in src and x[:max(1,len(x)-1)] not in src: E(f,f"words「{w['w']}」不在本文")
    test(f,o.get('test'))
    if m=='lesson':
        L=o.get('lesson',[]); 
        if len(L)<4: E(f,'lesson 少於 4 節')
        for i,x in enumerate(L):
            need(f,x,['h','z','b'])
            if x.get('table'):
                n=len(x['table'].get('head',[]))
                for r in x['table'].get('rows',[]):
                    if len(r)!=n: E(f,f'lesson[{i}] 表格欄數不符')
    if m=='koten':
        if not o.get('text'): E(f,'缺 text')
        for i,t in enumerate(o.get('text',[])):
            need(f,t,['t','src','ja','yomi','gendai','zh'])
            for l in t.get('ja',[]): ruby(f,f'text[{i}].ja',l)
            if len(t.get('ja',[]))!=len(t.get('yomi',[])): E(f,f"text[{i}] ja {len(t.get('ja',[]))} 行、yomi {len(t.get('yomi',[]))} 行")
            for y in t.get('yomi',[]):
                if re.search('[一-龯ァ-ヺゐゑ]',y): E(f,f'text[{i}].yomi 應為現代發音的平假名：{y[:30]}')
    if m=='guide':
        g=o.get('guide',{}); need(f,g,['style','next'])
        if not o.get('works') and not g.get('plot'): E(f,'guide 缺 plot 或 works')
        for w in o.get('works',[]): need(f,w,['t','a','y','b','s','lv'])
        for u in [x.get('u','') for x in g.get('where',[])+o.get('works',[])]:
            if u and not u.startswith('https://'): E(f,'連結要 https：'+u)
        t=json.dumps(o,ensure_ascii=False)
        for x in re.findall('「([^「」]{31,})」',t): Wn(f,'長引文，請確認不是原文：'+x[:40])
    if m=='write':
        w=o.get('write',{}); need(f,w,['task','taskZh','min','max','form','plan','phrases','model','modelZh','rubric'])
def year(id):
    f=f'years/{id}'; p=f'{R}/raw/years/{id}.json'
    try: o=json.load(open(p,encoding='utf-8'))
    except Exception as x: E(f,f'JSON 錯誤 {x}'); return
    walk(f,o); need(f,o,['id','age','lead','env','events','goals','day','timetable','eval','tips'])
def exam(id):
    f=f'exams/{id}'; p=f'{R}/raw/exams/{id}.json'
    try: o=json.load(open(p,encoding='utf-8'))
    except Exception as x: E(f,f'JSON 錯誤 {x}'); return
    walk(f,o); need(f,o,['id','y','title','kind','min','total','intro','parts'])
    al=[q for q in o.get('parts',[]) for q in q.get('qs',[])]; test(f,al,o.get('total'),'parts.qs',6)
    for i,x in enumerate(o.get('parts',[])):
        need(f,x,['title','qs'])
        for l in x.get('passage',[]) or []: ruby(f,f'parts[{i}].passage',l)
def asks():
    """raw/ask.json：発問放在課文哪一句。每條對應一條 qs；空字串＝讀完全篇才問；其餘在全篇只可以出現一次"""
    A=json.load(open(R+'/raw/ask.json',encoding='utf-8')); full={u['id'] for u in UNITS if u['mode']=='full'}
    if set(A)!=full: E('ask.json',f'課不對：{sorted(set(A)^full)}')
    for id in full&set(A):
        n=len(json.load(open(f'{R}/raw/units/{id}.json',encoding='utf-8'))['qs']); s=''
        if n!=len(A[id]): E('ask.json',f'{id} 有 {n} 條発問，這裏有 {len(A[id])} 條')
        for p in sorted(glob.glob(f"{R}/data/texts/{S[id]['text']}-*.json")):
            for x in json.load(open(p,encoding='utf-8'))['p']:
                if x and x[0] not in('t','i'): s+='\n'+re.sub(r'[\s　]','',re.sub(r'\{([^{}:;]+)[:;][^{}]+\}',r'\1',''.join(t if isinstance(t,str) else t[0] for t in x[2])))
        for i,at in enumerate(A[id]):
            if at and s.count(at)!=1: E('ask.json',f'{id} 第 {i+1} 條「{at}」在課文出現 {s.count(at)} 次')
if __name__=='__main__':
    a=sys.argv[1:]
    if not a: asks()
    if not a: a=[u['id'] for u in UNITS]+['y:'+os.path.basename(x)[:-5] for x in glob.glob(R+'/raw/years/*.json')]+['x:'+os.path.basename(x)[:-5] for x in glob.glob(R+'/raw/exams/*.json')]
    for i in a:
        if i.startswith('y:'): year(i[2:])
        elif i.startswith('x:'): exam(i[2:])
        else: unit(i)
    print('\n'.join(ERR[:80])); print('\n'.join('(提示) '+w for w in WARN[:30])); print(f'{len(a)} 個，錯誤 {len(ERR)}，提示 {len(WARN)}'); sys.exit(1 if ERR else 0)
