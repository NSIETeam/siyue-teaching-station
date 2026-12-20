"""Check an approved selection and render simple lessons from one shared manuscript."""
import argparse,json,sys,csv,re
from pathlib import Path
from collections import Counter
ROLES=['检测','知识','例','变式','收束','训练']
levels={'A','S','S+'}
def check(d,root):
 errors=[];notes=[];rows=[];seen=set(d.get('已用组',[]));ids=set();known=set(d['已学'])
 ka,qa=set(d['知识范围']),set(d['题型范围'])
 if not ka or not qa or not (ka|qa)<=levels:errors.append('难度池为空或含未知档位')
 if not d.get('项目') or not d['讲次']:errors.append('缺项目或讲次')
 for k,L in enumerate(d['讲次'],1):
  title=L['标题'];time=Counter();count=Counter();pair=Counter();module=None;stage=0;current=None;unpaired=set()
  if not title.strip():errors.append('缺讲名')
  for x in L['条目']:
   tag=x['ID'];role=x['角色'];key=x['知识ID'];typ=x.get('题级','');lev=x['知识级'];q=role in ('检测','例','变式','训练')
   def err(s):errors.append(f'{k}讲 {tag} {s}')
   if not tag or tag in ids:err('素材编号缺失或重用')
   if role not in ROLES:err('未知角色')
   ns=0 if role=='检测' else 2 if role=='训练' else 1
   if ns<stage:err('环节次序错误')
   stage=ns
   if not key or lev not in ka or q and typ not in qa:err('知识或题级越界')
   if x.get('状态')!='已核' and not (d.get('演示') and x.get('状态')=='示例'):err('素材未经审核')
   if not x.get('出处','').strip():err('缺少原件位置')
   if not x.get('正文'):err('正文为空')
   if miss:=set(x.get('先修',[]))-known:err('缺先修 '+','.join(sorted(miss)))
   if miss:=set(x.get('依赖',[]))-ids:err('缺前置材料 '+','.join(sorted(miss)))
   if role=='知识':
    if not x.get('模块'):err('缺模块名')
    known.add(key);module=key;current=None;unpaired.add(key)
    if not any(isinstance(t,dict) and '表' in t or isinstance(t,str) and '**' in t for t in x['正文']):notes.append(tag+' 检查重点加粗')
   elif key not in known:err('未学或未讲的知识 '+key)
   if role in ('例','变式') and module!=key:err('例变与当前模块不对应')
   if role=='例':current=tag;pair[tag]=0;unpaired.discard(key)
   if role=='变式':
    if not current or x.get('对应')!=current:err('变式须跟随对应例题')
    else:pair[current]+=1
   if q:
    group=x.get('去重组') or tag
    if group in seen:err('去重组已用 '+group)
    seen.add(group)
    if not x.get('答案','').strip() or not x.get('答案依据','').strip():err('缺答案、评价标准或依据')
   if not isinstance(x['分钟'],int) or x['分钟']<0:err('分钟须为非负整数')
   if '留白行' in x and (not isinstance(x['留白行'],int) or x['留白行']<0):err('留白行须为非负整数')
   for z in x['正文']:
    if isinstance(z,str):
     if z.count('**')%2:err('加粗标记不成对')
     if re.search('待核对|公式待核|【答案】|【解析】',z):err('正文疑似含答案或待核标记')
    elif isinstance(z,dict) and '图' in z:
     p=(root/z['图']).resolve()
     if not p.is_relative_to(root) or not p.is_file() or p.suffix.lower() not in {'.jpg','.png','.jpeg'}:err('缺原图或图片路径错误')
     if not 0<float(z.get('宽cm',9))<=17:err('图宽超界')
    elif isinstance(z,dict) and '表' in z:
     t=z['表']
     if not t or not t[0] or not all(len(u)==len(t[0]) and all(isinstance(v,str) for v in u) for u in t):err('表格不是矩形文字表')
    else:err('不支持的段落，需用原生复杂母稿流程')
   ids.add(tag);count[role]+=1;time[role]+=x['分钟']
   label=role+str(count[role])
   rows.append([k,title,label,tag,key,lev,typ,x.get('去重组') or tag,x['出处'],x.get('答案依据',''),x['分钟']])
  if unpaired:errors.append(title+' 知识点未配例题 '+','.join(sorted(unpaired)))
  for tag,n in pair.items():
   if n!=L.get('每例变式',1):errors.append(tag+' 变式数量不符')
  if not count['知识'] or not count['例']:errors.append(title+' 缺正文知识或例题')
  for r in ['检测','训练']:
   if not count[r] and L.get(r+'分钟',0)>0:errors.append(title+' 缺'+r)
   if r+'分钟' in L and L[r+'分钟']!=time[r]:notes.append(title+' '+r+'时间与目标不符')
  total=sum(time.values())-(0 if L.get('训练计入',False) else time['训练'])-(0 if L.get('检测计入',True) else time['检测'])
  notes.append(f'{title} 课内 {total}/{L["课内分钟"]} 分，检测 {time["检测"]} 分，训练 {time["训练"]} 分')
  if total>L['课内分钟']:errors.append(title+' 课内超时')
  if total<.85*L['课内分钟']:notes.append(title+' 课内预留超过15%，检查是否缺内容')
 return errors,notes,rows
def build(d,root,out,teacher):
 from docx import Document
 from docx.shared import Pt,Cm
 from docx.oxml import OxmlElement
 from docx.oxml.ns import qn
 from docx.enum.text import WD_COLOR_INDEX
 doc=Document();s=doc.sections[0];s.page_width=Cm(21);s.page_height=Cm(29.7)
 s.top_margin=s.bottom_margin=Cm(1.8);s.left_margin=s.right_margin=Cm(1.88)
 def fmt(p,mid=False,new=False,keep=False):
  a=p.paragraph_format;a.left_indent=a.right_indent=a.first_line_indent=Pt(0);a.line_spacing=1.5
  a.space_before=a.space_after=Pt(0);a.keep_with_next=keep;a.page_break_before=new;p.alignment=int(mid)
 def add(p,txt='',head=0,y=False):
  from docx.shared import RGBColor
  for i,z in enumerate(txt.split('**')):
   if not z:continue
   r=p.add_run(z);r.bold=bool(head or i%2);r.font.name='Times New Roman';r.font.size=Pt(14 if head==1 else 10.5);r.font.color.rgb=RGBColor(0,0,0)
   r._element.rPr.rFonts.set(qn('w:eastAsia'),'黑体' if head else '宋体')
   if y:r.font.highlight_color=WD_COLOR_INDEX.YELLOW
 def par(txt='',head=0,new=False,mid=False,keep=False,y=False):
  p=doc.add_paragraph(style='Heading '+str(head) if head else 'Normal')
  fmt(p,mid or head==1,new,keep or bool(head));add(p,txt,head,y);return p
 role='教师版' if teacher else '学生版'
 if d.get('演示'):s.header.paragraphs[0].text='流程演示稿　仅展示编排与版式'
 ft=s.footer.paragraphs[0];fmt(ft,True);add(ft,role+'　');field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'PAGE');ft._p.append(field)
 for k,L in enumerate(d['讲次'],1):
  par(f'第 {k:02d} 讲　'+L['标题'],1,k>1)
  cnt=Counter();items=L['条目']
  for x in items:
   r=x['角色'];cnt[r]+=1
   if r in ('检测','训练') and cnt[r]==1:
    label='课前检测' if r=='检测' else '课后限时训练'
    par(label+'　'+str(sum(z['分钟'] for z in items if z['角色']==r))+' 分钟',1,r=='训练')
   if r=='知识':par(f'{cnt[r]:02d}　'+x['模块'],2,cnt[r]==1 and cnt['检测']>0)
   elif r=='收束':par('课堂小结',2)
   else:par(r+' '+str(cnt[r])+'　'+x['题级'],keep=True)
   for z in x['正文']:
    if isinstance(z,str):par(z)
    elif '表' in z:
     table=doc.add_table(rows=len(z['表']),cols=len(z['表'][0]));table.style='Table Grid'
     table.rows[0]._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
     for i,row in enumerate(z['表']):
      for j,v in enumerate(row):
       p=table.cell(i,j).paragraphs[0];fmt(p);add(p,v)
    else:
     shape=par(mid=True,keep=bool(z.get('图例'))).add_run().add_picture(str(root/z['图']),width=Cm(z.get('宽cm',9)))
     if shape.height>Cm(21):shape.width=int(shape.width*Cm(21)/shape.height);shape.height=Cm(21)
     if z.get('图例'):par(z['图例'],mid=True)
   if teacher:
    for t in ('答案','解析','点拨'):
     if x.get(t):par(t+'　'+x[t],y=True)
   else:
    for _ in range(x.get('留白行',0)):par('　')
 doc.save(out/(role+'.docx'))
def main():
 p=argparse.ArgumentParser();p.add_argument('plan',type=Path);p.add_argument('--out',type=Path)
 args=p.parse_args();d=json.loads(args.plan.read_text('utf-8-sig'));root=args.plan.resolve().parent
 errors,notes,rows=check(d,root)
 print('\n'.join(notes+errors))
 if errors:return 2
 if args.out:
  args.out.mkdir(parents=True,exist_ok=False)
  for t in (False,True):build(d,root,args.out,t)
  with (args.out/'选材与课时.csv').open('x',encoding='utf-8-sig',newline='') as fp:
   w=csv.writer(fp);w.writerow('讲次 讲名 编号 素材ID 知识ID 知识级 题级 去重组 出处 答案依据 分钟'.split())
   for row in rows:w.writerow(["'"+z if isinstance(z,str) and z.lstrip().startswith(('=','+','-','@')) else z for z in row])
 return 0
if __name__=='__main__':
 try:sys.exit(main())
 except (KeyError,TypeError,ValueError,OSError,ImportError) as e:sys.exit('计划或环境需核对：'+str(e))
