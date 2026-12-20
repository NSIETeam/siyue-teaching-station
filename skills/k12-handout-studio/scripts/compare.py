"""Read-only, conservative comparison for the studio's block-labelled Word files."""
from pathlib import Path
from zipfile import ZipFile
import re,sys,hashlib,xml.etree.ElementTree as ET
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
M='{http://schemas.openxmlformats.org/officeDocument/2006/math}'
A='{http://schemas.openxmlformats.org/drawingml/2006/main}'
R='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
def scan(path,teacher):
 errors=[];seq=[];questions=[];answers=[];lesson='';current='';teacherimg=False
 with ZipFile(path) as z:
  e=ET.fromstring(z.read('word/document.xml'));rels={x.get('Id'):x.get('Target') for x in ET.fromstring(z.read('word/_rels/document.xml.rels'))}
  if not teacher:
   if any(list(e.iter(W+t)) for t in ('vanish','del','ins','commentReference','webHidden')):errors.append('学生文件含隐藏内容、批注或修订，须查原件')
   for k in z.namelist():
    if re.match(r'word/(header|footer|comments|footnotes|endnotes).*xml$',k) and re.search('答案|解析|参考解答|教师版',z.read(k).decode('utf8')):errors.append('查学生版附件 '+k)
  for x in e.find(W+'body'):
   t=''.join(n.text or '' for n in x.iter() if n.tag in [W+'t',M+'t']).strip()
   mark=any(h.get(W+'val')=='yellow' for h in x.iter(W+'highlight'))
   images=[]
   for b in x.iter(A+'blip'):
    src=rels.get(b.get(R+'embed'),'')
    if src.startswith('media/'):images.append(hashlib.sha256(z.read('word/'+src)).hexdigest())
    else:errors.append('外部或特殊图片需人工比对')
   if not teacher and (mark or re.search(r'【答案】|【解析】|^参考答案(?:[：:\s]|$)',t)):errors.append('学生版疑似泄答 '+t[:12])
   if re.match(r'^第\s*\d+\s*讲',t):lesson=t;current=''
   match=re.match(r'^(检测|例|变式|训练)\s*\d+',t)
   if match:
    current=(lesson,match.group());questions.append(current)
   if re.match(r'^(答案|解析|点拨)[\s：:]',t):
    if not teacher:errors.append('学生版含教师区')
    if not mark:errors.append('未检出黄色 '+str(current))
    if t.startswith('答案'):answers.append(current)
    teacherimg=True
    continue
   if teacher and teacherimg and not t and images:continue
   if t:teacherimg=False
   if t or images:seq.append((t,images))
 if not questions:errors.append('题号规则未识别')
 if len(set(questions))!=len(questions):errors.append('存在重复编号')
 if teacher and answers!=questions:errors.append('答案与题号可能不匹配')
 return seq,questions,errors
if __name__=='__main__':
 if len(sys.argv)!=3:sys.exit('用法 compare.py 学生版.docx 教师版.docx')
 a,u,bad=scan(sys.argv[1],False);b,v,other=scan(sys.argv[2],True);bad+=other
 if u!=v:bad.append('题号或次序不一致')
 if a!=b:
  n=next((i for i,(x,y) in enumerate(zip(a,b)) if x!=y),min(len(a),len(b)))
  bad.append('共享图文首个差异在有效块 '+str(n+1)+'，请结合原件复查')
 print('学生题数',len(u),'教师题数',len(v),'待核',len(bad))
 for item in bad[:20]:print(item)
 sys.exit(1 if bad else 0)
