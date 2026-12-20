"""Create a project without overwriting originals; take a fresh inventory snapshot."""
from pathlib import Path
import argparse,csv,hashlib,shutil,datetime
from collections import defaultdict
A=Path(__file__).resolve().parents[1]/'assets'
DIRS=['00_收件箱/待分类','00_收件箱/缺件或待核','01_教材与考情/教材与课标','01_教材与考情/进度范围与样卷',
 '02_原始资料/教辅与旧讲义','02_原始资料/原卷与答案','03_选材索引','04_材料与图音/共用材料','04_材料与图音/分项母稿',
 '05_分讲讲义','06_期末必刷','07_专项训练','08_相似题与错题','09_模拟卷','10_复盘与勘误','11_模板与规范','99_历史归档']
TABLES={
 '03_选材索引/教材与知识.csv':'知识ID,学段,学科,教材版本年份,册次,单元,章节,小节,规范知识点,别名,先修ID,知识难度,讲解来源与页段,审核状态',
 '03_选材索引/题与材料.csv':'素材ID,知识ID,角色,题型或活动,题型难度,依赖ID,共用组,去重组,原文件,原页题号,答案或量规出处,附件,审定依据,审核状态,预计分钟,授权范围',
 '03_选材索引/卷样本.csv':'可比组,卷ID,年份,地区,卷类,知识ID,对应题号,命中分值,全卷总分,是否计入,理由',
 '03_选材索引/讲次用题.csv':'班级代号,批次,讲次,环节,题号,知识ID,素材ID,去重组,来源与定位,预计分钟,实耗分钟,备注',
 '10_复盘与勘误/勘误.csv':'日期,素材ID,讲次题号,版本,原文,依据,建议订正,涉及版本,状态,复查结果',
 '10_复盘与勘误/课后记录.csv':'学期班级代号,讲次,知识ID,素材ID,作答人数,错误人数,典型错因,补练ID,用时,下次调整'}
def safe(root,p):
 p=root/p
 if not p.resolve().is_relative_to(root): raise ValueError('路径越出项目目录')
 return p
def init(root):
 for d in DIRS: safe(root,d).mkdir(exist_ok=True,parents=True)
 for path,header in TABLES.items():
  p=safe(root,path)
  if not p.exists():
   with p.open('x',encoding='utf-8-sig',newline='') as o: csv.writer(o).writerow(header.split(','))
 for name in ['教师任务单.txt','编排示范.json']:
  p=safe(root,'11_模板与规范/'+name)
  if not p.exists(): shutil.copyfile(A/name,p)
def cell(s):return "'"+s if s.lstrip().startswith(('=','+','-','@')) else s
def scan(root):
 seen={};rows=[]
 for folder in sorted({p.split('/')[0] for p in DIRS if p[:2] in ('00','01','02','04')}):
  for p in sorted(safe(root,folder).rglob('*')):
   if p.name.startswith(('~$','.')) or not p.is_file() or p.is_symlink() or not p.resolve().is_relative_to(root):continue
   h=hashlib.sha256()
   try:
    with p.open('rb') as fp:
     for block in iter(lambda:fp.read(1024**2),b''):h.update(block)
    key=h.hexdigest();name=p.relative_to(root).as_posix()
    rows.append([cell(name),p.stat().st_size,key,cell(seen.get(key,'')),'待内容核对']);seen.setdefault(key,name)
   except OSError as exc:rows.append([cell(p.name),'','','',type(exc).__name__])
 out=safe(root,'03_选材索引/文件盘点_'+datetime.datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.csv')
 with out.open('x',encoding='utf-8-sig',newline='') as fp:
  w=csv.writer(fp);w.writerow(['相对路径','字节数','SHA256','内容完全相同的首份','状态']);w.writerows(rows)
 print(out,len(rows))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('action',choices=['init','scan']);p.add_argument('folder',type=Path);args=p.parse_args()
 r=args.folder.resolve()
 if args.action=='init':init(r);print(r)
 elif (r/'03_选材索引').is_dir():scan(r)
 else:p.error('请先对项目目录执行 init')
