/* ============ 题目批量上传（拖文件 → 真解析 → 字段映射 → 校验 → 入库结果） ============
   解析在浏览器本地做，见 js/parse-file.js：
   csv/tsv/txt 走 RFC4180，xlsx/docx 自己解 zip，xls 明确拒绝。
   解析失败不写半截、不塞示例数据；示例只保留一个显式按钮，并在界面上标「演示」。
*/
(function(){
  /* 系统字段：key / 名称 / 是否必需 / 表头别名（小写比较） */
  const FIELDS=[
    {k:'stem', label:'题干', req:true, aliases:['题干','题目','试题','问题','content','question']},
    {k:'answer', label:'答案', aliases:['答案','参考答案','answer']},
    {k:'analysis', label:'解析', aliases:['解析','解答','分析','explain']},
    {k:'type', label:'题型', aliases:['题型','类型','type']},
    {k:'difficulty', label:'难度', aliases:['难度','难度系数','difficulty']},
    {k:'knowledgePoints', label:'知识点', aliases:['知识点','考点','kp']},
    {k:'grade', label:'年级', aliases:['年级','grade']},
    {k:'subject', label:'学科', aliases:['学科','科目','subject']},
    {k:'source', label:'来源', aliases:['来源','出处','年份','source']},
    {k:'region', label:'地区', aliases:['地区','区域','region']}
  ];
  const FIELD_OF={}; FIELDS.forEach(f=>{ FIELD_OF[f.k]=f; });

  /* 显式的「演示数据」——只在点按钮时用，任何解析路径都不会回退到这里 */
  const MOCK_HEADERS=['题干','年级','难度','知识点','答案'];
  const MOCK_ROWS=[
    ['计算：(−4)² − 2 × (−3) 的值。','七年级','2','有理数混合运算','22'],
    ['若 2x − 3 = 7，则 x 的值为（  ）','七年级','1','一元一次方程','5'],
    ['解不等式 3x − 2 > 4x + 1，并在数轴上表示解集。','七年级','2','一元一次不等式','x < −3'],
    ['在 Rt△ABC 中，∠C=90°，AC=3，BC=4，求 AB。','八年级','1','勾股定理','5'],
    ['因式分解：x² − 5x + 6。','八年级','2','因式分解','(x−2)(x−3)'],
    ['','九年级','3','二次函数',''],
    ['已知二次函数 y = x² − 4x + 3，求顶点坐标。','九年级','3','二次函数','(2,−1)']
  ];

  let step=1;
  let fileName='';
  let sheetName='';
  let demo=false;
  let headers=[];
  let rows=[];
  let mapping={};        /* 源列 index → 字段 key（或 '' 忽略） */
  let warnings=[];
  let meta={};
  let parseBusy=false;
  let parseErr='';
  let parseMs=0;
  let keepDup=false;     /* 重复题是否也导入，默认不导 */
  let result={ok:0,dup:0,missing:0,fail:0,log:[],ms:0,writeMs:0}; /* 第三步的数据 */

  /* ---------------- 表头别名 ---------------- */
  function normCol(s){
    return String(s==null?'':s)
      .replace(/[\s\u3000]/g,'')
      .replace(/[（(][^）)]*[）)]/g,'')
      .replace(/[:：*＊]/g,'')
      .toLowerCase();
  }
  function guess(col){
    const n=normCol(col);
    if(!n) return '';
    let hit=FIELDS.find(f=>f.aliases.some(a=>a===n));
    if(!hit) hit=FIELDS.find(f=>f.aliases.some(a=>n.indexOf(a.toLowerCase())>=0));
    return hit?hit.k:'';
  }

  /* 解析结束后的自动映射：一个字段只占一列，先到先得（题干优先） */
  function autoMap(){
    mapping={};
    const order=FIELDS.slice().sort((a,b)=>(b.req?1:0)-(a.req?1:0));
    headers.forEach((h,i)=>{
      const g=guess(h);
      if(!g) return;
      if(Object.keys(mapping).some(k=>mapping[k]===g)) return;
      if(order.some(f=>f.k===g)) mapping[i]=g;
    });
  }

  /* ---------------- 页面骨架 ---------------- */
  function render(root){
    root.innerHTML=`
      <div class="page-head"></div>

      <div class="steps" id="upSteps">
        <div class="step" data-s="1"><span class="step-num">1</span>选择文件</div>
        <div class="step" data-s="2"><span class="step-num">2</span>字段映射</div>
        <div class="step" data-s="3"><span class="step-num">3</span>导入结果</div>
      </div>

      <div id="upBody"></div>
    `;
    paint(root);
  }

  function paint(root){
    const steps=root.querySelectorAll('#upSteps .step');
    steps.forEach(el=>el.classList.toggle('active',+el.dataset.s===step));
    steps.forEach(el=>el.classList.toggle('done',+el.dataset.s<step));
    const body=root.querySelector('#upBody');
    if(step===1) body.innerHTML=view1();
    if(step===2) body.innerHTML=view2();
    if(step===3) body.innerHTML=view3();
    bind(root,body);
    if(step===1) window.WorkBuddyReview?.mount(body.querySelector('#wbReview'));
  }

  /* ---- 第一步：选文件（含解析状态与错误） ---- */
  function view1(){
    return `
      <div class="card card-pad">
        <div class="row" style="justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div><h2 class="card-title">上传讲义拆题</h2><p class="small muted">上传 Word 或 PDF，自动识别题号并保留原稿供校对。</p></div>
          <a class="btn btn-primary" href="resources.html#handout-intake">上传讲义</a>
        </div>
      </div>
      <div class="card card-pad">
        <div class="drop" id="drop">
          <div class="drop-ico">${Icons.icon('upload')}</div>
          <div class="d-t">把 Excel / CSV / Word 拖进来，或点击选择文件</div>
          <div class="d-s">支持 .xlsx .csv .tsv .txt .docx，在浏览器里直接解析；.xls 请先另存为 .xlsx；首行为列名</div>
        </div>
        <input type="file" id="fileInput" accept=".xlsx,.xls,.csv,.tsv,.txt,.docx" hidden>
        <div class="row mt16" style="gap:16px;flex-wrap:wrap">
          <span class="small muted">没有现成文件？</span>
          <button class="btn btn-sm" id="demoBtn">载入示例数据（演示）</button>
          <button class="btn btn-sm btn-ghost" id="tplBtn">下载导入模板</button>
        </div>
        <div id="upMsg" style="margin-top:14px">${parseMsgHtml()}</div>
      </div>

      <section class="card card-pad" id="wbReview" aria-label="WorkBuddy 拆题包导入"></section>

      <div class="rules-line">
        <button class="link-btn" id="rulesToggle" type="button" aria-expanded="false">导入规则 ▾</button>
        <div class="rules-box" id="rulesBox" hidden>
          <table class="table">
            <tbody>
              <tr><td style="width:150px" class="strong">必填</td><td class="small muted">题干。缺题干的整行跳过，结果里会列出前几条行号与原因</td></tr>
              <tr><td class="strong">去重</td><td class="small muted">题干 + 答案完全一致视为重复，默认跳过；可在映射页勾选「重复题也导入」</td></tr>
              <tr><td class="strong">归属</td><td class="small muted">默认进个人空间（不共享），需要共享可在题库管理里逐条提交</td></tr>
              <tr><td class="strong">拆分</td><td class="small muted">Word 里一张表 = 一份表头 + 数据行；纯段落稿按空行或「题干：/答案：/解析：」切题</td></tr>
              <tr style="border-bottom:none"><td class="strong">标签</td><td class="small muted">导入后为「未打标」，可到 AI 打标批量补知识点与难度</td></tr>
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function parseMsgHtml(){
    if(parseBusy){
      return `<div class="notice notice-info small" id="parseState">
        <div>解析中… <b>${Utils.esc(fileName)}</b>（在本机浏览器里解析，不上传服务器）</div>
      </div>`;
    }
    if(parseErr){
      return `<div class="notice notice-warn small" id="parseErr" data-err="1">
        <div><b>解析失败：</b>${Utils.esc(parseErr)}<br><span class="muted">没有载入任何示例数据；请检查文件格式，或另存为标准 xlsx / csv 再试。</span></div>
      </div>`;
    }
    return '';
  }

  /* ---- 第二步：映射 + 预览 + 校验 ---- */
  function mappedLabel(col){
    const k=mapping[col];
    return k&&FIELD_OF[k]?FIELD_OF[k].label:'';
  }

  function view2(){
    const pf=preflight();
    const mappedCols=Object.keys(mapping).length;
    const unmapped=headers.map((h,i)=>i).filter(i=>!mapping[i]);
    const preview=rows.slice(0,5);
    return `
      <div class="card">
        <div class="card-head"><div><div class="card-title">字段映射</div>
          <div class="card-sub">${Utils.esc(fileName)}${sheetName&&sheetName!==fileName?' · 工作表「'+Utils.esc(sheetName)+'」':''} · 共 ${rows.length} 行 · 已映射 ${mappedCols} 列${unmapped.length?' · 未映射 '+unmapped.length+' 列':''}</div></div>
          <button class="btn btn-sm" id="back1">重新选择文件</button></div>
        <div class="card-pad">
          ${demo?'<div class="notice notice-warn small" style="margin-bottom:10px"><div>当前是内置<b>示例数据（演示）</b>，不是文件解析结果。</div></div>':''}
          ${warnings.length?`<div class="notice notice-warn small" style="margin-bottom:10px"><div>${warnings.map(w=>Utils.esc(w)).join('；')}</div></div>`:''}
          ${headers.map((h,i)=>`
            <div class="map-row">
              <span class="m-src">${Utils.esc(h)||'（空列名）'}${mapping[i]?'':'<span class="tag tag-gray" style="margin-left:6px">未映射</span>'}</span>
              <span class="m-arrow">→</span>
              <select class="select m-dst" data-col="${i}">
                <option value="">忽略此列</option>
                ${FIELDS.map(f=>`<option value="${f.k}" ${mapping[i]===f.k?'selected':''}>${f.label}${f.req?'（必填）':''}</option>`).join('')}
              </select>
            </div>`).join('')}
          ${unmapped.length?`<div class="small muted mt8">未映射的列：${unmapped.map(i=>Utils.esc(headers[i]||('列'+(i+1)))).join('、')}（不会导入）</div>`:''}
          <div class="notice notice-warn small mt16"><div>题干列必须映射，否则无法导入。其余列可留空，导入后到题库补齐。</div></div>

          <div class="small muted mt16" style="margin-bottom:6px">前 5 行预览（真实数据）</div>
          <div class="table-scroll">
            <table class="table" id="previewTbl">
              <thead><tr><th style="width:44px">行</th>${headers.map((h,i)=>`<th class="small ${mapping[i]?'strong':''}">${Utils.esc(mappedLabel(i)||h||('列'+(i+1)))}</th>`).join('')}</tr></thead>
              <tbody>${preview.map((r,ri)=>`<tr><td class="small muted">${ri+2}</td>${headers.map((h,i)=>`<td class="small">${Utils.esc(String(r[i]==null?'':r[i]).slice(0,80))}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${headers.length+1}" class="center muted">没有数据行</td></tr>`}</tbody>
            </table>
          </div>

          <div class="mt16" id="pfBox">
            <div class="row" style="gap:14px;flex-wrap:wrap">
              <span class="small">可导入 <b style="color:var(--up)">${pf.ok}</b> 题</span>
              <span class="small">缺题干 <b>${pf.missing.length}</b> 行</span>
              <span class="small">重复 <b>${pf.dupCount}</b> 题（与题库或本文件重复）</span>
            </div>
            ${pf.missing.length?`<div class="notice notice-warn small" style="margin-top:8px"><div>跳过 ${pf.missing.length} 行（缺题干）：${pf.missing.slice(0,3).map(m=>'第 '+m.row+' 行 · '+Utils.esc(m.reason)).join('；')}${pf.missing.length>3?'；…':''}</div></div>`:''}
            ${pf.dupCount?`<label class="switch-row small" style="margin-top:8px;display:flex;gap:8px;align-items:center;cursor:pointer"><input type="checkbox" id="keepDup" ${keepDup?'checked':''}><span>重复题也导入（默认跳过）</span></label>`:''}
          </div>

          <div class="row mt20" style="justify-content:flex-end">
            <button class="btn" id="back2">上一步</button>
            <button class="btn btn-primary" id="doImport">开始导入 ${pf.ok} 题</button>
          </div>
        </div>
      </div>`;
  }

  /* ---- 第三步：结果 ---- */
  function view3(){
    const r=result;
    const skipOk=r.log.filter(l=>l.state==='ok');
    const others=r.log.filter(l=>l.state!=='ok');
    const view=[];
    if(others.length) view.push(...others.slice(0,60));
    if(skipOk.length) view.push(...skipOk.slice(0,20));
    return `
      <div class="card">
        <div class="card-head"><div><div class="card-title">导入结果</div>
          <div class="card-sub">${Utils.esc(fileName)}${sheetName&&sheetName!==fileName?' · 工作表「'+Utils.esc(sheetName)+'」':''} · ${r.rows} 行 · 耗时 ${Number(r.ms).toFixed(1)} ms（解析 ${r.parseMs} ms + 入库 ${Number(r.writeMs).toFixed(1)} ms）</div></div>
          <button class="btn btn-sm" id="again">再传一批</button></div>
        <div class="grid g3" style="padding:18px;gap:0">
          <div class="stat" style="border:none"><div class="stat-label">成功入库</div><div class="stat-val">${r.ok}</div><div class="stat-foot">已写入 ${Store.questions({owner:'personal'}).length} 道个人题</div></div>
          <div class="stat" style="border:none;border-left:1px solid var(--line)"><div class="stat-label">重复跳过</div><div class="stat-val">${r.dup}</div><div class="stat-foot">题干 + 答案一致</div></div>
          <div class="stat" style="border:none;border-left:1px solid var(--line)"><div class="stat-label">缺题干跳过 / 失败</div><div class="stat-val">${r.missing}${r.fail?' / '+r.fail:''}</div><div class="stat-foot">没有写入任何半截数据</div></div>
        </div>
        ${demo?'<div class="card-pad" style="padding-top:0"><div class="notice notice-warn small"><div>本次写入的是内置<b>示例数据（演示）</b>，不是文件解析结果；可在题库里删掉。</div></div></div>':''}
        ${r.missingList&&r.missingList.length?`<div class="card-pad" style="padding-top:0"><div class="notice notice-warn small"><div>跳过 ${r.missing} 行（缺题干）：${r.missingList.slice(0,3).map(m=>'第 '+m.row+' 行 · '+Utils.esc(m.reason)).join('；')}</div></div></div>`:''}
        <table class="table">
          <thead><tr><th style="width:72px">行</th><th>内容</th><th style="width:120px">结果</th></tr></thead>
          <tbody>${view.map(l=>`<tr>
            <td class="small muted">第 ${l.row} 行</td>
            <td class="small ${l.state==='ok'?'':'muted'}" style="line-height:1.7">${Utils.esc(l.text||'（空）')}</td>
            <td>${l.state==='ok'?'<span class="tag tag-green">已入库</span>'
              :l.state==='dup'?'<span class="tag tag-orange">重复跳过</span>'
              :l.state==='missing'?'<span class="tag tag-red">缺题干</span>'
              :'<span class="tag tag-red">'+Utils.esc(l.reason||'失败')+'</span>'}</td>
          </tr>`).join('')||'<tr><td colspan="3" class="center muted">没有任何行</td></tr>'}</tbody>
        </table>
        ${r.log.length>view.length?`<div class="small muted" style="padding:8px 18px">其余 ${r.log.length-view.length} 行已省略（成功行只列前 20 条）</div>`:''}
        <div class="card-pad row" style="justify-content:flex-end;gap:8px">
          <button class="btn" id="goTagger">去 AI 打标</button>
          <button class="btn btn-primary" id="goLibrary">去题库查看</button>
        </div>
      </div>`;
  }

  /* ---------------- 预检：缺题干 / 重复（先算后写） ---------------- */
  function dupKey(stem,answer){ return String(stem||'').trim()+'||'+String(answer||'').trim(); }
  function byKeyMap(){
    const byKey={};
    Object.keys(mapping).forEach(i=>{ if(mapping[i]) byKey[mapping[i]]=+i; });
    return byKey;
  }
  function cell(r,byKey,k){
    const i=byKey[k];
    return i===undefined?'':String(r[i]==null?'':r[i]).trim();
  }

  function preflight(){
    const byKey=byKeyMap();
    const exist=new Set(Store.get().questions.map(q=>dupKey(q.stem,q.answer)));
    const seen={};
    const pf={ok:0,missing:[],dup:[],dupCount:0};
    rows.forEach((r,idx)=>{
      const row=idx+2;
      const stem=cell(r,byKey,'stem');
      if(!stem){ pf.missing.push({row:row,reason:'题干为空'}); return; }
      const answer=cell(r,byKey,'answer');
      const k=dupKey(stem,answer);
      const dupHit=exist.has(k)||!!seen[k];
      if(dupHit){
        pf.dup.push({row:row,reason:exist.has(k)?'题库里已有同一题干+答案':'本文件内重复'});
        pf.dupCount++;
        if(!keepDup) return;
      }
      seen[k]=1;
      pf.ok++;
    });
    return pf;
  }

  /* ---------------- 事件 ---------------- */
  function bind(root,body){
    if(step===1){
      const drop=body.querySelector('#drop'), fi=body.querySelector('#fileInput');
      if(!drop||!fi) return;
      drop.onclick=()=>{ if(!parseBusy) fi.click(); };
      drop.ondragover=e=>{e.preventDefault(); drop.classList.add('over');};
      drop.ondragleave=()=>drop.classList.remove('over');
      drop.ondrop=e=>{
        e.preventDefault(); drop.classList.remove('over');
        const f=e.dataTransfer.files&&e.dataTransfer.files[0];
        if(f) takeFile(f,root);
      };
      fi.onchange=()=>{ if(fi.files&&fi.files[0]) takeFile(fi.files[0],root); };
      body.querySelector('#demoBtn').onclick=()=>{
        fileName='示例数据（演示）'; sheetName=''; demo=true; parseErr=''; warnings=[]; meta={}; parseMs=0;
        headers=MOCK_HEADERS.slice(); rows=MOCK_ROWS.map(r=>r.slice());
        autoMap(); step=2; paint(root);
      };
      body.querySelector('#tplBtn').onclick=downloadTemplate;
      const rt=body.querySelector('#rulesToggle'), rb=body.querySelector('#rulesBox');
      if(rt && rb) rt.onclick=function(){
        const open=rb.hidden;
        rb.hidden=!open;
        rt.setAttribute('aria-expanded',open?'true':'false');
        rt.textContent=open?'导入规则 ▴':'导入规则 ▾';
      };
    }

    if(step===2){
      body.querySelector('#back1').onclick=()=>{ step=1; paint(root); };
      body.querySelector('#back2').onclick=()=>{ step=1; paint(root); };
      body.querySelectorAll('.m-dst').forEach(sel=>{
        sel.onchange=()=>{
          const i=+sel.dataset.col;
          const v=sel.value;
          if(v){
            /* 一个字段只能映射一列：换列时把旧列清掉 */
            Object.keys(mapping).forEach(k=>{ if(+k!==i && mapping[k]===v) delete mapping[k]; });
            mapping[i]=v;
          } else delete mapping[i];
          paint(root);
        };
      });
      const kd=body.querySelector('#keepDup');
      if(kd) kd.onchange=()=>{ keepDup=kd.checked; paint(root); };
      body.querySelector('#doImport').onclick=()=>{
        if(Object.values(mapping).indexOf('stem')<0){ Utils.toast('请先映射「题干」列','err'); return; }
        runImport(root);
      };
    }

    if(step===3){
      body.querySelector('#again').onclick=()=>{
        step=1; fileName=''; sheetName=''; demo=false; headers=[]; rows=[]; mapping={};
        warnings=[]; meta={}; parseErr=''; keepDup=false; paint(root);
      };
      body.querySelector('#goTagger').onclick=()=>App.navigate('tagger');
      body.querySelector('#goLibrary').onclick=()=>App.navigate('library');
    }
  }

  function downloadTemplate(){
    const csv='\uFEFF题干,答案,解析,题型,难度,知识点,年级,学科,来源\n"示例：计算 (−4)² − 2 × (−3) 的值。","22","先算乘方，再算乘法，最后相减","解答题","2","有理数混合运算","七年级","数学","2025 期末"\n';
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url; a.download='题目导入模板.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),4000);
  }

  /* ---------------- 读文件 → 解析 ---------------- */
  async function takeFile(file,root){
    fileName=file.name; sheetName=''; demo=false; parseErr=''; warnings=[]; meta={}; parseMs=0;
    headers=[]; rows=[]; mapping={}; parseBusy=true; step=1;
    paint(root);
    const t0=(performance&&performance.now)?performance.now():Date.now();
    try{
      if(!window.ParseFile) throw new Error('解析组件未加载（缺 js/parse-file.js），请刷新页面');
      const r=await ParseFile.parse(file);
      parseMs=Math.round(((performance&&performance.now)?performance.now():Date.now())-t0);
      headers=r.headers||[]; rows=r.rows||[]; sheetName=r.sheet||''; warnings=r.warnings||[]; meta=r.meta||{};
      if(!headers.length) throw new Error('没有读到表头（首行应是列名）');
      autoMap();
      parseBusy=false; step=2; paint(root);
      if(!rows.length) Utils.toast('只有表头，没有数据行','err');
      else Utils.toast('解析完成：'+rows.length+' 行 · '+headers.length+' 列 · '+parseMs+' ms','ok');
    }catch(e){
      parseBusy=false;
      parseErr=(e&&e.message)||String(e)||'未知错误';
      headers=[]; rows=[]; mapping={};
      paint(root);
      Utils.toast('解析失败：'+parseErr,'err');
    }
  }

  /* ---------------- 导入：先算后写 ---------------- */
  function normType(v){
    const s=String(v||'').trim();
    if(!s) return '解答题';
    if(/选择|单选|多选|choice/i.test(s)) return '选择题';
    if(/填空|fill|blank/i.test(s)) return '填空题';
    if(/解答|计算|证明|应用|answer/i.test(s)) return '解答题';
    if(/判断/.test(s)) return '判断题';
    return s.slice(0,12);
  }
  function normDiff(v){
    const s=String(v||'').trim();
    if(!s) return 2;
    const n=parseFloat(s.replace(/[^\d.]/g,''));
    if(!isFinite(n)) return 2;
    if(n>0&&n<=1) return Math.max(1,Math.min(5,Math.ceil(n*5)));   /* 难度系数 0.7 → 4 */
    return Math.max(1,Math.min(5,Math.round(n)));
  }
  function pickModule(grade,kps){
    const mods=Seed.modules;
    const hit=mods.find(m=>kps.some(k=>m.name.indexOf(k)>=0||m.chapterName.indexOf(k)>=0||(m.kps||[]).some(x=>x.indexOf(k)>=0)));
    if(hit) return hit.id;
    const byGrade=mods.find(m=>m.grade===grade);
    return (byGrade||mods[0]).id;
  }

  function runImport(root){
    const t0=(performance&&performance.now)?performance.now():Date.now();
    const byKey=byKeyMap();
    const exist=new Set(Store.get().questions.map(q=>dupKey(q.stem,q.answer)));
    const seen={};
    const plan=[];
    const log=[];
    const missingList=[];
    let ok=0,dup=0,missing=0,fail=0;

    rows.forEach((r,idx)=>{
      const row=idx+2;
      const stem=cell(r,byKey,'stem');
      if(!stem){
        missing++; missingList.push({row:row,reason:'题干为空'});
        log.push({row:row,state:'missing',reason:'缺题干',text:'（题干为空）'});
        return;
      }
      const answer=cell(r,byKey,'answer');
      const k=dupKey(stem,answer);
      if(!keepDup && (exist.has(k)||seen[k])){
        dup++;
        log.push({row:row,state:'dup',text:stem.slice(0,70)});
        seen[k]=1;
        return;
      }
      seen[k]=1;
      const grade=cell(r,byKey,'grade')||'七年级';
      const subject=cell(r,byKey,'subject')||(window.Seed?'数学':'');
      let kps=cell(r,byKey,'knowledgePoints').split(/[、;；,，]/).map(s=>s.trim()).filter(Boolean);
      /* 表格里没填知识点的，入库时按题干自动打标（和打标页同一套规则），
         不再留下「未打标」的上传题 */
      if(!kps.length && window.TagRules) kps=TagRules.forStem(stem, subject).knowledgePoints;
      try{
        plan.push({
          stem:stem,
          grade:grade,
          type:normType(cell(r,byKey,'type')),
          difficulty:normDiff(cell(r,byKey,'difficulty')),
          knowledgePoints:kps,
          region:cell(r,byKey,'region')||'通用',
          answer:answer,
          module:pickModule(grade,kps),
          owner:'personal',
          tagged:true,
          /* 新增字段一律放后面，原有字段名不动 */
          subject:subject,
          source:cell(r,byKey,'source')||'',
          analysis:cell(r,byKey,'analysis')||'',
          importedAt:Date.now()
        });
        ok++;
        log.push({row:row,state:'ok',text:stem.slice(0,70)});
      }catch(e){
        fail++;
        log.push({row:row,state:'fail',reason:(e&&e.message)||'写入前校验失败',text:stem.slice(0,70)});
      }
    });

    /* 真正写：一处 save，失败前的数据不会落盘（plan 里全是校验过的） */
    const w0=(performance&&performance.now)?performance.now():Date.now();
    const st=Store.get();
    plan.forEach(q=>{ q.id=q.id||Utils.uid('q'); st.questions.unshift(q); });
    if(plan.length) Store.save();
    const writeMs=Math.round(((performance&&performance.now)?performance.now():Date.now())-w0);

    result={
      ok:ok,dup:dup,missing:missing,fail:fail,log:log,missingList:missingList,
      ms:+(((performance&&performance.now)?performance.now():Date.now())-t0).toFixed(1),
      parseMs:parseMs,writeMs:+writeMs.toFixed(1),rows:rows.length
    };
    step=3;
    paint(root);
    if(ok) Utils.toast('导入 '+ok+' 题'+(dup?'，重复跳过 '+dup+' 题':''),'ok');
    else Utils.toast('没有导入任何题'+(missing?'：'+missing+' 行缺题干':''),'err');
  }

  /* 自检用：当前状态快照（不影响界面） */
  function dbg(){
    const pf=preflight();
    return {
      step:step, fileName:fileName, sheet:sheetName, demo:demo,
      headers:headers.slice(), rows:rows.length, mapping:Object.assign({},mapping),
      mapped:{stem:Object.values(mapping).indexOf('stem')>=0},
      fields:Object.values(mapping), warnings:warnings.slice(), meta:meta,
      parseErr:parseErr, parseMs:parseMs, preflight:pf, result:result
    };
  }

  Modules.upload={render};
  window.Upload=Modules.upload;
  window.Upload._dbg=dbg;
})();
