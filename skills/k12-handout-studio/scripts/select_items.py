"""Filter one project or one coherent material group. Keep a reason for each exclusion."""
from pathlib import Path
import csv,argparse,datetime
def load(p,needed):
 with p.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f)
  if not set(needed.split())<=set(r.fieldnames or []):raise ValueError('表头不匹配 '+p.name)
  return [{k:(v or '').strip() for k,v in line.items()} for line in r if any(line.values())]
def split(v):return {t.strip() for t in v.replace('，',',').replace('、',',').split(',') if t.strip()}
def main():
 p=argparse.ArgumentParser()
 p.add_argument('project',type=Path)
 for name in ('knowledge','task'):p.add_argument('--'+name,default='A,S,S+')
 for name in ('target','learned','materials','class-id','batch'):p.add_argument('--'+name,default='')
 p.add_argument('--out',type=Path);a=p.parse_args()
 root=a.project.resolve();base=root/'03_选材索引'
 ks=load(base/'教材与知识.csv','知识ID 规范知识点 先修ID 知识难度 审核状态')
 qs=load(base/'题与材料.csv','素材ID 知识ID 角色 题型难度 依赖ID 去重组 审核状态 原文件 原页题号 答案或量规出处')
 used=load(base/'讲次用题.csv','班级代号 批次 素材ID 去重组')
 changes=load(root/'10_复盘与勘误/勘误.csv','素材ID 状态')
 index={k['知识ID']:k for k in ks}
 if len(index)!=len(ks) or '' in index or len(set(q['素材ID'] for q in qs))!=len(qs) or any(not q['素材ID'] for q in qs):raise ValueError('知识或素材 ID 重复或空白')
 kset,qset,targets,learned,materials=map(split,(a.knowledge,a.task,a.target,a.learned,a.materials))
 if not kset or not qset or not (kset|qset)<={'A','S','S+'}:raise ValueError('仅支持 A、S、S+')
 if targets-set(index):raise ValueError('目标知识 ID 不在本项目')
 if a.batch and not a.class_id:raise ValueError('指定批次时也需指定班级代号')
 if not a.class_id:print('未指定班级，本轮不排除历史用题')
 used=[u for u in used if a.class_id and u['班级代号']==a.class_id and (not a.batch or u['批次']==a.batch)]
 taken={u['去重组'] or u['素材ID'] for u in used}
 usedids={u['素材ID'] for u in used}
 review={x['素材ID'] for x in changes if x['状态'] not in ('已核','已复核','已关闭')}
 out=a.out or base/('筛选_'+datetime.datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.csv')
 result=[];n=0
 for r in qs:
  why=[];tid=r['素材ID'];key=r['知识ID'];k=index.get(key,{});kind=r['角色'];group=r['去重组'] or tid
  if targets and key not in targets:why.append('非本次目标')
  if not k:why.append('知识未定位')
  if k.get('审核状态')!='已核' or r['审核状态']!='已核':why.append('尚未核定')
  if k.get('知识难度') not in kset:why.append('知识级未选')
  if kind not in ('知识','材料','收束') and r['题型难度'] not in qset:why.append('题级未选')
  if miss:=split(k.get('先修ID',''))-learned:why.append('缺先修 '+','.join(sorted(miss)))
  if miss:=split(r['依赖ID'])-materials:why.append('缺前置材料 '+','.join(sorted(miss)))
  if tid in review or key in review:why.append('有未决勘误')
  if group in taken or tid in usedids:why.append('该班已用')
  if not r['原文件'] or not r['原页题号']:why.append('缺出处')
  if kind not in ('知识','材料','收束') and not r['答案或量规出处']:why.append('缺评价依据')
  n+=int(not why)
  result.append(['候选' if not why else '排除','，'.join(why),tid,key,k.get('规范知识点',''),k.get('知识难度',''),r['题型难度'],kind,group,r['原文件'],r['原页题号']])
 with out.open('x',encoding='utf-8-sig',newline='') as fp:
  w=csv.writer(fp);w.writerow('结果 原因 素材ID 知识ID 知识点 知识级 题级 角色 去重组 原文件 定位'.split())
  for row in sorted(result,key=lambda u:u[0]!='候选'):w.writerow(["'"+v if v.startswith(('=','+','-','@')) else v for v in row])
 print('候选',n,'排除',len(result)-n,out)
if __name__=='__main__':
 try:main()
 except (ValueError,KeyError,OSError) as e:raise SystemExit(str(e))
