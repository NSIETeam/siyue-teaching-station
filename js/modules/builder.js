/* ============ 自动组讲义（选教材版本 → 核对讲次与例题结构 → 生成框架） ============
   一讲 = 若干模块；每个模块 = 若干例题，每道例题后面跟固定数量的练习（例1 练1 练2 例2 …）；
   讲末再挂两组：练习题（中等）与巩固题（偏难），从本讲所有模块里挑，不重复已用题。
   这些数量都按讲记在 plan[i].mods / plan[i].practice，点表格行就能改。
*/
(function(){
  /* 默认结构取自「模型配置」里的选题策略（没配过就是 2 例 / 每例 2 练 / 讲末 3+2） */
  function defaults(){
    const m=((window.Store&&Store.settings())||{}).model||{};
    /* 只兜下限：题量没有上限，配置里填 20 例就该是 20 例，不能被悄悄压回 8 */
    const cl=(v,d,a)=>Math.max(a,parseInt(v,10)||d);
    return {ex:cl(m.ex,2,1),lp:cl(m.lp,2,0),practice:cl(m.practice,3,0),consolidate:cl(m.consolidate,2,0)};
  }
  const DEF=defaults();
  let sel={edition:'人教版',grade:'七年级',term:'上学期',year:'2025'};
  let planId=null;                    // 当前讲次表对应的教材 id
  let plan=[];                        // [{no,title,included,mods:[{id,ex,lp}],practice,consolidate}]
  let prefixUser=null;               // 用户手改过的标题前缀（重渲染后保留）
  let lastGen=null;                  // 上次生成的结果摘要（留在本页显示，别只靠 toast）
  let splitState={status:'idle',err:''};   // 讲义真题（SplitBank）加载状态
  let simIds={};                     // 靠题干相似度兜底命中的真题（关键词没命中，单独统计）
  let selLoaded=false;               // 上次选过的教材版本在首次渲染时套用

  /* 优先题源：真实键名是 Store.settings().model.prefer（模型配置页写的那份）
     取值 split（讲义真题）/ gen（生成题）/ mix（真题优先，不够补生成题），默认 split。 */
  function preferOf(){
    const s=((window.Store&&Store.settings())||{}).model||{};
    return s.prefer||'split';
  }
  function preferLabel(p){
    return p==='gen'?'生成题':(p==='mix'?'混合（真题优先，不够补生成题）':'讲义真题优先');
  }

  /* 讲义真题是按需加载的（js/splitbank.js 约 1MB）：加载失败不抛到整页，记下原因降级 */
  async function ensureSplit(){
    if(!window.SplitBank){
      splitState={status:'fail',err:'页面里没有 SplitBank（js/split.js 未加载）'};
      return false;
    }
    if(SplitBank.isLoaded()){ splitState={status:'ok',err:''}; return true; }
    try{
      await SplitBank.ensure();
      splitState={status:'ok',err:''};
      return true;
    }catch(e){
      splitState={status:'fail',err:(e&&e.message)||'讲义真题加载失败'};
      return false;
    }
  }

  /* ---------- 教材版本联动 ---------- */
  function index(){ return Seed.textbookIndex(); }
  function editions(){ return Object.keys(index()); }
  function gradesOf(ed){ const i=index(); return Object.keys(i[ed]||{}); }
  function termsOf(ed,gr){ const i=index(); return (i[ed]||{})[gr]||[]; }
  function editionLabel(ed){
    const gs=gradesOf(ed);
    return gs.some(g=>g.indexOf('高')===0)?'（高中）':'（初中）';
  }
  function normalize(){
    const eds=editions();
    if(!eds.includes(sel.edition)) sel.edition=eds[0];
    const gs=gradesOf(sel.edition);
    if(!gs.includes(sel.grade)) sel.grade=gs[0];
    const ts=termsOf(sel.edition,sel.grade);
    if(!ts.includes(sel.term)) sel.term=ts[0];
    return syncPlan();
  }
  function blank(mid){ return {id:mid,ex:DEF.ex,lp:DEF.lp}; }
  function syncPlan(){
    const t=Seed.findTextbook(sel.edition,sel.grade,sel.term);
    if(!t){ planId=null; plan=[]; return null; }
    if(planId!==t.id){
      planId=t.id;
      plan=t.lectures.map(l=>({
        no:l.no, title:l.title, included:true,
        mods:(l.modules||[]).map(blank),
        practice:DEF.practice, consolidate:DEF.consolidate
      }));
    }
    return t;
  }

  /* ---------- 题量与结构摘要 ---------- */
  function structOf(p){
    let ex=0,lp=0;
    p.mods.forEach(function(m){ ex+=m.ex; lp+=m.ex*m.lp; });
    return {ex:ex,lp:lp,end:(p.practice||0)+(p.consolidate||0),total:ex+lp+(p.practice||0)+(p.consolidate||0)};
  }
  function countQ(p){ return p.included?structOf(p).total:0; }
  function labelSeq(ex,lp){
    const out=[]; let n=0;
    for(let i=1;i<=ex;i++){
      out.push('例'+i);
      for(let j=1;j<=lp;j++) out.push('练'+(++n));
    }
    return out;
  }

  /* ---------- 页面 ---------- */
  function render(root){
    /* 首次渲染前套用上次的教材选择：老师打开页面就该是上次那册，不用再选三个下拉 */
    if(!selLoaded){ selLoaded=true; loadSel(); }
    const t=normalize();
    const total=plan.filter(p=>p.included).length;
    const totalQ=plan.reduce((a,p)=>a+countQ(p),0);

    root.innerHTML=`
      <div class="page-head between">
        <div class="steps inline">
          <div class="step active"><span class="step-num">1</span>选教材（记住上次）</div>
          <div class="step"><span class="step-num">2</span>结构自动排好</div>
          <div class="step"><span class="step-num">3</span>一键生成整册</div>
        </div>
        <label class="switch-row small" title="打开这一页就自动跑完：大纲 → 挑题 → 生成讲义 → 落盘。关掉就回到原来的手动点按钮。">
          <input type="checkbox" id="autoCk" ${autoMode()?'checked':''}><span>全自动（不用点生成）</span>
        </label>
      </div>

      <div id="autoBar"></div>
      <div class="builder-grid">
        <div class="card card-pad">
          <div class="form">
            <div class="field"><label class="label">教材版本 <span class="req">*</span></label>
              <select class="select" id="edSel">${editions().map(e=>`<option value="${Utils.esc(e)}" ${e===sel.edition?'selected':''}>${Utils.esc(e)}${editionLabel(e)}</option>`).join('')}</select>
            </div>
            <div class="field"><label class="label">年级 <span class="req">*</span></label>
              <select class="select" id="grSel">${gradesOf(sel.edition).map(g=>`<option ${g===sel.grade?'selected':''}>${Utils.esc(g)}</option>`).join('')}</select>
            </div>
            <div class="field"><label class="label">学期 <span class="req">*</span></label>
              <select class="select" id="tmSel">${termsOf(sel.edition,sel.grade).map(x=>`<option ${x===sel.term?'selected':''}>${Utils.esc(x)}</option>`).join('')}</select>
            </div>
            <div class="field"><label class="label">年度</label>
              <select class="select" id="yrSel">${['2025','2026'].map(y=>`<option ${y===sel.year?'selected':''}>${y}</option>`).join('')}</select>
            </div>
            <div class="field"><label class="label">讲义标题前缀</label><input class="input" id="titlePrefix" value="${Utils.esc(prefixUser!==null?prefixUser:(t?t.grade+t.subject:'')+sel.term.replace('学期',''))}"></div>
          </div>
          <div class="notice notice-ok small">
            <div>讲次表按所选教材自动展开${plan.length?`，共 <b>${plan.length}</b> 讲`:'，当前组合暂无教材'}。点任意一行可以改这一讲放几个模块、每模块几道例题、每道例题跟几道练习。</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div class="row" style="gap:10px;align-items:baseline">
            <div class="card-title">讲次与例题结构</div>
            <div class="card-sub" style="margin-top:0">${t?`${Utils.esc(t.edition)} · ${Utils.esc(t.grade)} · ${Utils.esc(t.term)} · 共 ${plan.length} 讲`:'请选择教材版本'}</div>
          </div></div>
          <div class="table-scroll" style="max-height:520px">
            <table class="table">
              <thead><tr>
                <th style="width:34px"><input type="checkbox" id="ckAll" ${total===plan.length&&plan.length?'checked':''}></th>
                <th style="width:40%">讲次</th><th>模块 / 例练</th><th style="width:78px">题量</th>
              </tr></thead>
              <tbody>
                ${plan.map((p,i)=>{
                  const st=structOf(p);
                  return `<tr class="${p.included?'':'tr-off'} row-adj" data-adj="${i}" title="点击调整这一讲的例题结构">
                  <td><input type="checkbox" class="rowck" data-i="${i}" ${p.included?'checked':''}></td>
                  <td><div class="strong">第${i+1}讲</div><div class="small muted">${Utils.esc(p.title)}</div></td>
                  <td>${p.mods.length?p.mods.map(m=>`<span class="mod-chip on static">${Utils.esc(modName(m.id))}</span>`).join(' '):'<span class="small muted">未配置</span>'}
                    <div class="build-struct">${p.mods.length?`例 ${st.ex} 道 · 练习 ${st.lp} 道　讲末 练习 ${p.practice||0} + 巩固 ${p.consolidate||0}`:'—'}</div>
                  </td>
                  <td class="small muted">${countQ(p)} 题</td>
                </tr>`;
                }).join('')||'<tr><td colspan="4" class="center muted">当前组合暂无讲次</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="card-pad" style="border-top:1px solid var(--line)">
            <div class="row spread">
              <span class="small muted">已选 <b class="up">${total}</b> 讲 · 预计 <b class="up">${totalQ}</b> 题</span>
              <div class="row">
                <button class="btn btn-sm" id="resetCk">重置勾选</button>
                <button class="btn btn-primary" id="genBtn">生成整册讲义</button>
              </div>
            </div>
            <div class="small muted" style="margin-top:8px">优先题源：<b>${Utils.esc(preferLabel(preferOf()))}</b><span id="splitState">${splitStateText()}</span> · 在 <a class="link-inline" href="model.html">模型配置</a> 里改。优先真题时逐块先用讲义真题、不够再用生成题补，块上标来源。</div>
          </div>
        </div>
      </div>
      <div id="jobBanner"></div>
      <div id="genResult"></div>
    `;
    renderResult(root);
    refreshBanner(root);
    setTimeout(function(){ bindAuto(root); },0);

    ['edSel','grSel','tmSel'].forEach(id=>{
      root.querySelector('#'+id).addEventListener('change',()=>{
        sel.edition=root.querySelector('#edSel').value;
        sel.grade=root.querySelector('#grSel').value;
        sel.term=root.querySelector('#tmSel').value;
        planId=null;
        plan=[];
        saveSel();
        render(root);
      });
    });
    root.querySelector('#yrSel').addEventListener('change',e=>{ sel.year=e.target.value; saveSel(); });
    root.querySelector('#titlePrefix').addEventListener('input',e=>{ prefixUser=e.target.value; });

    Utils.on(root,'change','.rowck',function(e,n){
      e.stopPropagation();
      plan[+n.dataset.i].included=n.checked; render(root);
    });
    const ckAll=root.querySelector('#ckAll');
    if(ckAll) ckAll.addEventListener('change',function(){
      const v=this.checked; plan.forEach(p=>p.included=v); render(root);
    });

    /* 整行可点 = 调整（不再单独放「调整」按钮） */
    Utils.on(root,'click','tr.row-adj',function(e,n){
      if(e.target.closest('input,button,a,label')) return;
      adjust(root,+n.dataset.adj);
    });

    root.querySelector('#resetCk').onclick=function(){
      plan.forEach(p=>p.included=true); render(root);
      Utils.toast('已恢复全部讲次','ok');
    };
    root.querySelector('#genBtn').onclick=function(){
      generate(root,t||autoOutline).catch(function(e){ Utils.toast('生成失败：'+((e&&e.message)||e),'err'); });
    };
  }

  function modName(id){ const m=Seed.modules.find(x=>x.id===id); return m?m.name:id; }
  function modOf(id){ return Seed.modules.find(x=>x.id===id)||{id:id,name:id,grade:''}; }

  /* 数字改成 − / + 步进：手机上不用弹数字键盘，拇指也点得准。
     max 传 null 就不写 max 属性——题量没有上限，步进器只管往下不封顶。 */
  function numBox(label,val,min,max,attrs){
    return `<label class="adj-num"><span>${label}</span><span class="stepper">`
      + `<button type="button" class="st-btn" data-step="-1" aria-label="减少">−</button>`
      + `<input class="input" type="number" min="${min}"${max==null?'':` max="${max}"`} value="${val}" ${attrs}>`
      + `<button type="button" class="st-btn" data-step="1" aria-label="增加">+</button>`
      + `</span></label>`;
  }

  /* ---------- 单讲调整：模块 + 每模块例题数/练习数 + 讲末两组 ---------- */
  function adjust(root,i){
    const p=plan[i];
    const rowsHtml=()=>p.mods.map(function(m){
      const mod=modOf(m.id);
      const seq=labelSeq(m.ex,m.lp);
      return `<div class="adj-row" data-mid="${Utils.esc(m.id)}">
        <div class="adj-info">
          <div class="adj-name">${Utils.esc(mod.name)}<span class="small muted"> ${Utils.esc(mod.grade||'')}</span></div>
          <div class="adj-prev">${m.ex} 例 · ${m.ex*m.lp} 练　<span class="muted">${seq.join(' ')}</span></div>
        </div>
        ${numBox('例题',m.ex,1,null,'data-ex')}
        ${numBox('练/例',m.lp,0,null,'data-lp')}
        <button class="link-btn danger" type="button" data-del="${Utils.esc(m.id)}">移出</button>
      </div>`;
    }).join('')||'<div class="small muted" style="padding:8px 0">还没有模块，从下面选一个加进来</div>';

    const groups=Curriculum.chapters.map(function(c){
      return `<optgroup label="${Utils.esc(c.grade+' · 第'+c.no+'章 '+c.name)}">`+
        Curriculum.modulesOf(c.id).map(function(m){
          return `<option value="${m.id}" ${p.mods.some(x=>x.id===m.id)?'disabled':''}>${Utils.esc(m.name)}</option>`;
        }).join('')+`</optgroup>`;
    }).join('');

    Utils.modal(`<div class="modal-h">第${i+1}讲 · ${Utils.esc(p.title)}</div>
      <div class="card-sub" style="margin-bottom:12px">每道例题后面自动跟几道练习，按「例1 练1 练2 例2 …」排；讲末的练习题、巩固题从本讲所有模块里挑，不与例题重复。</div>
      <div class="adj-list" id="adjList">${rowsHtml()}</div>
      <div class="adj-add">
        <select class="select" id="adjPick"><option value="">加入模块…</option>${groups}</select>
        <button class="btn btn-sm" id="adjAddBtn">加入</button>
      </div>
      <div class="adj-end">
        <span class="adj-end-t">讲末</span>
        ${numBox('练习题',p.practice||0,0,null,'id="adjPractice"')}
        ${numBox('巩固题',p.consolidate||0,0,null,'id="adjConsolidate"')}
      </div>
      <div class="row mt20" style="justify-content:flex-end;gap:8px"><button class="btn" id="adjCancel">取消</button><button class="btn btn-primary" id="adjSave">确定</button></div>`);

    const list=Utils.qs('#adjList');
    /* − / + 按钮：改完派发 input，复用下面那条重排预览的逻辑 */
    const modalEl=document.getElementById('modal');
    if(modalEl && !modalEl.dataset.stepBound){
      modalEl.dataset.stepBound='1';
      modalEl.addEventListener('click',function(e){
        const b=e.target.closest('.st-btn'); if(!b) return;
        e.preventDefault();
        const inp=b.parentElement.querySelector('input'); if(!inp) return;
        const min=parseFloat(inp.min), max=parseFloat(inp.max);
        let v=(parseFloat(inp.value)||0)+(Number(b.dataset.step)||0);
        if(!isNaN(min)) v=Math.max(min,v);
        if(!isNaN(max)) v=Math.min(max,v);
        inp.value=v;
        inp.dispatchEvent(new Event('input',{bubbles:true}));
      });
    }
    /* 改例题数 / 练习数 → 立刻重排这一行的预览 */
    list.addEventListener('input',function(e){
      const row=e.target.closest('.adj-row'); if(!row) return;
      const m=p.mods.find(x=>x.id===row.dataset.mid); if(!m) return;
      const ex=row.querySelector('[data-ex]'), lp=row.querySelector('[data-lp]');
      m.ex=Math.max(1,parseInt(ex.value,10)||1);
      m.lp=Math.max(0,parseInt(lp.value,10)||0);
      const seq=labelSeq(m.ex,m.lp);
      row.querySelector('.adj-prev').innerHTML=m.ex+' 例 · '+m.ex*m.lp+' 练　<span class="muted">'
        +(seq.length>12?seq.slice(0,12).join(' ')+' …':seq.join(' '))+'</span>';
    });
    list.addEventListener('click',function(e){
      const b=e.target.closest('[data-del]'); if(!b) return;
      p.mods=p.mods.filter(x=>x.id!==b.dataset.del);
      list.innerHTML=rowsHtml();
      buildPick();
    });

    function buildPick(){
      Utils.qs('#adjPick').innerHTML='<option value="">加入模块…</option>'+Curriculum.chapters.map(function(c){
        return `<optgroup label="${Utils.esc(c.grade+' · 第'+c.no+'章 '+c.name)}">`+
          Curriculum.modulesOf(c.id).map(function(m){
            return `<option value="${m.id}" ${p.mods.some(x=>x.id===m.id)?'disabled':''}>${Utils.esc(m.name)}</option>`;
          }).join('')+`</optgroup>`;
      }).join('');
    }
    Utils.qs('#adjAddBtn').onclick=function(){
      const v=Utils.qs('#adjPick').value; if(!v) return;
      if(!p.mods.some(x=>x.id===v)) p.mods.push(blank(v));
      list.innerHTML=rowsHtml(); buildPick();
    };
    Utils.qs('#adjCancel').onclick=Utils.closeModal;
    Utils.qs('#adjSave').onclick=function(){
      /* 题量不设上限：只保「不能是负数」，填多少就按多少生成 */
      p.practice=Math.max(0,parseInt(Utils.qs('#adjPractice').value,10)||0);
      p.consolidate=Math.max(0,parseInt(Utils.qs('#adjConsolidate').value,10)||0);
      Utils.closeModal(); render(root);
    };
  }

  /* ---------- 取题 ----------
     优先真题时：每个模块先按「模块名 / 章名 / 知识点」在讲义真题里找（subject=数学，
     grade 先按本讲年级，再放宽到「未标注」），题量不够才用 QBank 的生成题补。
     每一道题都带 src（split / gen），块的 qsrc 记到题号上，块本身再给一个汇总 src。 */

  function splitPick(kwList, grade, need, exclude){
    if(!window.SplitBank || !SplitBank.isLoaded() || need<=0) return [];
    const seen={}; (exclude||[]).forEach(function(id){ seen[id]=1; });
    const out=[];
    function push(list, bySim){
      (list||[]).forEach(function(q){
        if(out.length>=need||!q||seen[q.id]) return;
        seen[q.id]=1; if(bySim) simIds[q.id]=1; out.push(q);
      });
    }
    kwList.filter(Boolean).forEach(function(kw){
      if(out.length>=need) return;
      let list=SplitBank.query({kw:kw, subject:'数学', grade:grade, size:Math.max(need*3,8), page:1}).list||[];
      if(list.length<need){
        list=list.concat(SplitBank.query({kw:kw, subject:'数学', grade:'未标注', size:Math.max(need*3,8), page:1}).list||[]);
      }
      push(list);
    });
    /* 关键词一条都没命中时才退回题干相似度（模块名 + 知识点当查询串）：
       宁可让生成题补位，也不要拿不贴合的真题充数；这类题单独计数，老师能在编辑器里换掉 */
    if(!out.length){
      /* 兜底最多占这个块的一半：另外一半交给生成题，避免整块都是「看起来像」的真题 */
      const cap=Math.min(3,Math.max(1,Math.floor(need/2)));
      const sim=SplitBank.similar(kwList.join(' '),{n:Math.max(need*4,12)})||[];
      const picked=[];
      sim.forEach(function(q){
        if(picked.length>=cap) return;
        if(q.subject&&q.subject!=='数学'&&q.subject!=='未标注') return;
        if(q.grade&&q.grade!==grade&&q.grade!=='未标注') return;
        picked.push(q);
      });
      push(picked,true);
    }
    return out;
  }

  function genPick(moduleId, want, exclude){
    if(want<=0) return [];
    const out=[];
    const seen={}; (exclude||[]).forEach(function(id){ seen[id]=1; });
    const res=QBank.query({module:moduleId,size:Math.max(want*4,12),page:1});
    (res.list||[]).forEach(function(q){
      if(out.length>=want||seen[q.id]) return;
      seen[q.id]=1; out.push(q);
    });
    return out;
  }

  function kwsOf(m){
    const mod=modOf(m.id);
    return [mod.name, mod.chapterName].concat(mod.kps||[]).filter(Boolean);
  }

  /* 一个模块的候选：先真题（若允许），再生成题 */
  function candidatesFor(m, grade, want, used, allowSplit, online){
    if (online) {
      const seen = new Set(used);
      return online.filter(({q}) => {
        if (seen.has(q.id)) return false;
        seen.add(q.id);
        return true;
      }).slice(0, want);
    }
    const out=[];
    if(allowSplit){
      splitPick(kwsOf(m), grade, want, used).forEach(function(q){ out.push({q:q,src:'split'}); });
    }
    if(out.length<want){
      const have=used.concat(out.map(function(x){ return x.q.id; }));
      genPick(m.id, want-out.length, have).forEach(function(q){ out.push({q:q,src:'gen'}); });
    }
    return out;
  }

  /* 难度升序；真题可能没带难度，缺省按 3（中等）算，避免出现 NaN 打乱排序 */
  function diffAsc(a,b){
    const da=Number(a&&a.q&&a.q.difficulty)||3, db=Number(b&&b.q&&b.q.difficulty)||3;
    return da-db;
  }

  function srcOfBlock(map, qids){
    let s=0,g=0;
    qids.forEach(function(id){ if(map[id]==='split') s++; else g++; });
    return s&&g?'mix':(s?'split':'gen');
  }

  function splitStateText(){
    if(splitState.status==='idle') return '';
    if(splitState.status==='ok') return '（讲义真题已载入）';
    return '（讲义真题加载失败：'+Utils.esc(splitState.err)+'）';
  }

  /* ---------- 生成：异步（要等 SplitBank），失败降级不空白 ----------
     opts.auto     全自动链路调用（不弹确认、不给按钮置忙以外的打断）
     opts.step     (文案) => void，给「全自动」进度条报当前步骤
     opts.deadline 挑题的截止时间戳：到点还没跑完就停作业、用已出的结果 + 规则结构收尾 */
  async function generate(root,t,opts){
    opts=opts||{};
    const step=function(s){ if(opts.step){ try{ opts.step(s); }catch(e){} } };
    const chosen=plan.filter(p=>p.included&&p.mods.length);
    if(!chosen.length){ Utils.toast('请至少保留一讲并配置题目模块','err'); return null; }
    const btn=root.querySelector('#genBtn');
    if(btn){ btn.disabled=true; btn.textContent='生成中…'; }
    /* 这次要自己跑，先把「上次那册」横幅收掉，免得跟进度卡打架 */
    bannerChecked=false; cancelWanted=false;
    paintBanner(root,null);
    step('准备题源');

    const prefer=preferOf();
    const notes=[];
    /* 降级留痕：模型没跑成时写一句人话，全自动面板和结果区都要看得见 */
    let degraded='';
    simIds={};
    let allowSplit=prefer!=='gen';
    let onlinePools;
    if (window.Real?.teachingBankReady()) {
      try {
        const modules = [...new Map(chosen.flatMap(lecture => lecture.mods).map(module => [module.id, module])).values()];
        const pools = [];
        for (let i = 0; i < modules.length; i += 4) {
          pools.push(...await Promise.all(modules.slice(i, i + 4).map(async module => {
            const [templates, handouts] = await Promise.all([
              Real.moduleQuestions(module.id),
              allowSplit ? Real.handoutCandidates(kwsOf(module).slice(0, 3), t.grade || sel.grade) : []
            ]);
            return [module.id, [
              ...handouts.map(q => ({q, src:'split'})),
              ...templates.items.map(q => ({q, src:'gen'}))
            ]];
          })));
        }
        onlinePools = new Map(pools);
        if (allowSplit && onlinePools.size) await ensureSplit();
        notes.push('已从教研室公共题库选题。');
      } catch (error) {
        onlinePools = null;
        notes.push('公共题库暂时无法读取，本次使用内置教研题。');
      }
    }
    if(!onlinePools && allowSplit){
      allowSplit=await ensureSplit();
      if(!allowSplit){
        notes.push('讲义真题加载失败：'+(splitState.err||'未知原因')+'，本次全部用生成题；不影响讲义生成。');
      }else{
        const ss=SplitBank.stats?SplitBank.stats():null;
        if(ss) notes.push('讲义真题库已载入：'+ss.total+' 道，按学科「数学」与年级「'+(t.grade||sel.grade)+'」筛。');
      }
    }else if (!allowSplit){
      notes.push('模型配置里的优先题源是「生成题」，本次没有取讲义真题。');
    }

    const usedAll={};   /* 全局去重：同一讲内不重复，跨讲也尽量不重复 */
    let emptyBlocks=0,splitQ=0,genQ=0,noSplitBlocks=0;
    const simUsed={};   /* 真正进了讲义的兜底真题 */
    const t0=(window.performance&&performance.now)?performance.now():Date.now();

    const poolsByLecture=[];
    let lectures=chosen.map(function(p,i){
      const grade=t.grade||sel.grade;
      const blocks=[];
      const used=[];
      const poolFor={};
      p.mods.forEach(function(m){
        const wantEx=m.ex, wantLp=m.ex*m.lp;
        const cands=candidatesFor(m, grade, wantEx+wantLp, used.concat(Object.keys(usedAll)), allowSplit, onlinePools?.get(m.id));
        poolFor[m.id]=cands;
        const qsrc={};
        cands.forEach(function(x){ qsrc[x.q.id]=x.src; if(x.src==='split'&&simIds[x.q.id]) simUsed[x.q.id]=1; });
        cands.forEach(function(x){ used.push(x.q.id); usedAll[x.q.id]=1; });
        if(!cands.length) emptyBlocks++;
        if(allowSplit && !cands.some(function(x){ return x.src==='split'; })) noSplitBlocks++;
        /* 评审意见：「所有题目编排的时候都需要难度递增」。
           整块按难度升序，再按 例1 练1 练2 例2 练3 练4 的顺序贴标签：
           出题顺序就是难度顺序，同时保留「例题 + 紧跟它的练习」这个原有结构。 */
        const sorted=cands.slice().sort(diffAsc);
        const qids=sorted.map(function(x){ return x.q.id; });
        const labels=[];
        let exNo=0, lpNo=0;
        while(labels.length<qids.length){
          labels.push('例'+(++exNo));
          if(labels.length>=qids.length) break;
          for(let j=0;j<(m.lp||1)&&labels.length<qids.length;j++) labels.push('练'+(++lpNo));
        }
        qids.forEach(function(id){ if(qsrc[id]==='split') splitQ++; else genQ++; });
        if(qids.length) blocks.push({module:m.id,qids:qids,labels:labels,src:srcOfBlock(qsrc,qids),qsrc:qsrc});
      });

      /* 讲末两组：本讲各模块的题池合起来（真题优先），按难度分档，跳过已用 */
      const pool=[];
      p.mods.forEach(function(m){
        const cands=candidatesFor(m, grade, 40, used.concat(Object.keys(usedAll)), allowSplit, onlinePools?.get(m.id));
        cands.forEach(function(x){ pool.push(x); });
      });
      pool.sort(diffAsc);
      const mid=Math.floor(pool.length/2);
      const easy=pool.slice(0,mid).filter(function(x){ return x.q.difficulty<=3; });
      const hard=pool.slice(mid);   /* 升序：巩固题也要从易到难，不再倒着排 */
      const pickP=(easy.length?easy:pool).slice(0,p.practice||0);
      const pickC=hard.filter(function(x){ return pickP.indexOf(x)<0; }).slice(0,p.consolidate||0);
      if(pickP.length){
        const qsrc={}; pickP.forEach(function(x){ qsrc[x.q.id]=x.src; if(x.src==='split'&&simIds[x.q.id]) simUsed[x.q.id]=1; });
        pickP.forEach(function(x){ if(x.src==='split') splitQ++; else genQ++; usedAll[x.q.id]=1; });
        blocks.push({module:'@practice',sec:'练习题',qids:pickP.map(function(x){return x.q.id;}),labels:pickP.map(function(x,k){return '习题'+(k+1);}),src:srcOfBlock(qsrc,pickP.map(function(x){return x.q.id;})),qsrc:qsrc});
      }
      if(pickC.length){
        const qsrc={}; pickC.forEach(function(x){ qsrc[x.q.id]=x.src; if(x.src==='split'&&simIds[x.q.id]) simUsed[x.q.id]=1; });
        pickC.forEach(function(x){ if(x.src==='split') splitQ++; else genQ++; usedAll[x.q.id]=1; });
        blocks.push({module:'@consolidate',sec:'巩固题',qids:pickC.map(function(x){return x.q.id;}),labels:pickC.map(function(x,k){return '巩固'+(k+1);}),src:srcOfBlock(qsrc,pickC.map(function(x){return x.q.id;})),qsrc:qsrc});
      }

      poolsByLecture.push(poolFor);
      return {id:Utils.uid('l'), title:`第${i+1}讲 ${p.title}`, blocks:blocks};
    });

    /* ---------- 模型挑题（大纲 → 讲义的最后一步，可关） ----------
       规则已经先把每讲的结构与候选池算好了：模型只重排「哪道当例题、哪几道当练习、
       讲末挑哪几道」。所以模型失败/超时/被限流时，规则结果原地可用，不用重算。

       一讲走同步；整册走服务端队列 —— 30 讲串行要 3–7 分钟，卡在前台等必然被关掉。
       点了就可以关页面，回来按 job id 续上进度。 */
    if(window.PickModel && PickModel.enabled() && lectures.length){
      step('模型挑题');
      const grade=t.grade||sel.grade;
      const jobs=[];
      chosen.forEach(function(p,i){
        const pools=poolsByLecture[i]||{};
        if(!Object.keys(pools).length) return;
        const body=PickModel.payload({title:p.title,grade:grade,plan:p,pools:pools,modName:modName});
        if(!(body.modules||[]).length) return;
        jobs.push({i:i, body:body});
      });

      if(jobs.length===1){
        /* 单讲：一次调用，等 6 秒就能看到结果，没必要走队列 */
        const r=await PickModel.pick(jobs[0].body);
        if(r.ok){
          const cov=PickModel.coverage?PickModel.coverage(r.data,chosen[jobs[0].i]):{want:1,hit:1};
          const blocks=PickModel.toBlocks(r.data,chosen[jobs[0].i],poolsByLecture[jobs[0].i]||{});
          if(blocks.length&&cov.hit>0){
            lectures=lectures.map(function(L,k){ return k===jobs[0].i?Object.assign({},L,{blocks:blocks}):L; });
            notes.push('模型挑题生效（1/1 讲，按解法覆盖分组，题号已校验）。');
          }else{
            degraded='模型没给出可用的模块结构';
            notes.push('模型挑题结果没有覆盖任何模块（题号基本不在候选池内），已降级为规则挑题。');
          }
        }else if(r.down){
          degraded='服务端模型未就绪';
          notes.push('服务端模型没就绪（没配密钥或模块没装），已降级为规则挑题。');
        }else if(r.limited){
          degraded='模型调用被限流';
          notes.push('模型调用被限流'+(r.retryAfter?`（${r.retryAfter}s 后可重试）`:'')+'，已降级为规则挑题。');
        }else{
          degraded=(r.reason||'模型没给出可用结构');
          notes.push('模型没给出可用结构（'+degraded+'），已降级为规则挑题。');
        }
      }else if(jobs.length>1){
        const jr=await refineByJob(root, jobs, chosen, lectures, poolsByLecture, opts);
        if(jr.down){
          degraded='服务端模型未就绪';
          notes.push('服务端模型没就绪（没配密钥或模块没装），已降级为规则挑题。');
        }else if(jr.error){
          degraded=jr.error;
          notes.push('整册后台生成没起来（'+jr.error+'），已降级为规则挑题。');
        }else if(jr.job){
          const g=jr.job;
          lectures=jr.lectures;
          if(jr.cancelled) notes.push(`已按你的要求停止生成：先出 ${jr.applied}/${g.total} 讲的模型结果，其余讲次用规则结构。`);
          else if(jr.applied){
            notes.push(`模型挑题生效 ${jr.applied}/${g.total} 讲（后台排队逐讲生成，题号已校验，越界丢弃）。`);
          }
          if(jr.thin&&!jr.applied){
            degraded='模型结果没有覆盖模块结构';
            notes.push(`模型挑题 ${jr.thin} 讲的结果都没覆盖到模块（题号基本不在候选池内），已降级为规则挑题。`);
          }else if(jr.thin){
            notes.push(`有 ${jr.thin} 讲的模型结果没覆盖模块结构，这些讲次保留规则挑题。`);
          }
          if(jr.timedOut){
            degraded='挑题超时';
            notes.push(`模型挑题超时（已出 ${jr.applied}/${g.total} 讲），其余讲次已降级为规则挑题。`);
          }
          if(g.status==='stopped'&&!jr.cancelled){
            degraded=degraded||'生成提前结束';
            notes.push('整册生成提前结束：'+(g.note||'今日额度用完或急停')+'，剩余讲次已用规则结构补全。');
          }
          if(g.failed){
            degraded=degraded||(g.failed+' 讲模型没给出可用结构');
            notes.push(`有 ${g.failed} 讲模型没给出可用结构，已用规则结构（不影响讲义完整性）。`);
          }
          if(g.skipped) notes.push(`有 ${g.skipped} 讲没跑到，已用规则结构补全。`);
        }
      }
    }

    /* 统计重算：blocks 可能被模型换过，旧计数不能沿用 */
    if(splitQ||genQ){
      splitQ=0; genQ=0;
      lectures.forEach(function(L){
        (L.blocks||[]).forEach(function(b){
          (b.qids||[]).forEach(function(id){ if(b.qsrc&&b.qsrc[id]==='split') splitQ++; else genQ++; });
        });
      });
    }

    const totalQ=splitQ+genQ;
    const ms=Math.round(((window.performance&&performance.now)?performance.now():Date.now())-t0);
    const simQ=Object.keys(simUsed).length;
    notes.push('题目已按难度递增排列（每块从易到难，练习题在巩固题之前）。');
    if(simQ) notes.push('真题里有 '+simQ+' 道是「题干相似度」兜底匹配的（模块名/知识点关键词没命中），可能不完全贴合，可在编辑器里换掉。');
    if(noSplitBlocks) notes.push('有 '+noSplitBlocks+' 个模块没匹配到讲义真题（关键词/相似度都没命中），这些块用生成题补。');
    if(emptyBlocks) notes.push('有 '+emptyBlocks+' 个模块两个题源都没有题，块留空待补。');

    let h=null;
    step(degraded?'生成讲义（已降级为规则挑题）':'生成讲义块并落盘');
    try{
      const prefixEl=root.querySelector('#titlePrefix');
      const prefix=((prefixUser!==null?prefixUser:(prefixEl&&prefixEl.value))||'').trim()||'数学讲义';
      h=Store.addHandout({
        title:`${prefix}·讲义（${chosen.length}讲）`,
        textbookId:t.id, edition:t.edition, grade:t.grade, term:t.term, year:sel.year,
        status:'draft', lectures:lectures
      });
      /* 讲义上记下这次用的是什么题源（可选字段，导出端不读，不影响版式） */
      Store.updateHandout(h.id,{srcStats:{split:splitQ,gen:genQ,prefer:prefer}});
      lastGen={handoutId:h.id,title:h.title,lessons:chosen.length,total:totalQ,split:splitQ,gen:genQ,sim:simQ,prefer:prefer,ms:ms,notes:notes,degraded:degraded,
               rows:lectures.map(function(L,li){
                 let s=0,g=0;
                 L.blocks.forEach(function(b){
                   (b.qids||[]).forEach(function(id){ if(b.qsrc&&b.qsrc[id]==='split') s++; else if(b.qsrc) g++; });
                 });
                 return {no:li+1,title:L.title,q:s+g,split:s,gen:g};
               })};
    }catch(e){
      notes.push('写入讲义失败：'+((e&&e.message)||e));
      lastGen={handoutId:null,title:'',lessons:chosen.length,total:totalQ,split:splitQ,gen:genQ,sim:simQ,prefer:prefer,ms:ms,notes:notes,degraded:degraded,rows:[]};
      Utils.toast('生成失败：'+((e&&e.message)||e),'err');
    }finally{
      if(btn){ btn.disabled=false; btn.textContent='生成整册讲义'; }
    }

    renderResult(root);
    const splitNote=allowSplit?' · 真题 '+splitQ+' / 生成 '+genQ:' · 生成 '+genQ;
    Utils.toast(`已生成 ${chosen.length} 讲 / ${totalQ} 题${splitNote}`, totalQ?'ok':'err');
    return lastGen;
  }

  /* ---------- 整册后台生成：界面只负责发起 + 显示进度 ---------- */
  const JOB_KEY='siyue.builder.job';
  const SEL_KEY='siyue.builder.sel';
  /* 存 id，也存这次「选了哪几讲」的指纹：老师改了勾选还照旧作业取结果，会把
     别的讲次的内容按位置塞进来，必须认得出选择变了。 */
  function hashOf(s){ let h=5381; for(let i=0;i<s.length;i++){ h=((h*33)^s.charCodeAt(i))>>>0; } return h.toString(36); }
  function selSig(chosen){ return hashOf(chosen.map(function(p){ return (p.title||'')+'#'+((p.mods||[]).length); }).join('|')); }
  function saveJob(id,sig){
    try{ localStorage.setItem(JOB_KEY,JSON.stringify({id:id,sig:sig||''})); }catch(e){}
  }
  function readJob(){
    try{
      const raw=localStorage.getItem(JOB_KEY)||'';
      if(!raw) return null;
      if(raw.charAt(0)==='{'){ const o=JSON.parse(raw); return o&&o.id?o:null; }
      return {id:raw,sig:''};          /* 旧格式：纯 id */
    }catch(e){ return null; }
  }
  function clearJob(){ try{ localStorage.removeItem(JOB_KEY); }catch(e){} }
  function loadSel(){
    try{
      const s=JSON.parse(localStorage.getItem(SEL_KEY)||'null');
      if(s&&s.edition&&editions().includes(s.edition)) Object.assign(sel,s);
    }catch(e){}
  }
  function saveSel(){ try{ localStorage.setItem(SEL_KEY,JSON.stringify(sel)); }catch(e){} }
  function sleep(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }

  /* 标签页标题带进度：老师切去看别的标签，回来瞄一眼就知道跑到哪了 */
  const BASE_TITLE=document.title;
  function setTitle(done,total){
    if(!total) return;
    document.title='('+done+'/'+total+') '+BASE_TITLE;
  }
  function clearTitle(){ document.title=BASE_TITLE; }

  /* 后台跑的时候切到别的标签就放慢轮询，别在看不见的时候白打请求 */
  function pollMs(){ return document.hidden?8000:2000; }

  /* 用户点了「停止生成」：当前这一讲跑完服务端就收工，已出的保留 */
  let cancelWanted=false;

  /* 作业里已完成的讲次 → 讲义 blocks。失败的讲次原样保留规则结构。
     判「失败」不看 HTTP 成没成，而看模型有没有真的覆盖到这一讲的模块：
     服务端会把模型漏掉的模块用池内补位凑齐，那种结果题量比规则少一半，不能认。 */
  function applyJob(job, chosen, lectures, poolsByLecture){
    const out=lectures.slice();
    let applied=0, thin=0;
    (job.items||[]).forEach(function(it){
      if(it.status!=='ok'||!it.data||!it.id) return;
      const idx=parseInt(String(it.id).replace('L',''),10);
      if(!(idx>=0)||!out[idx]||!chosen[idx]) return;
      const cov=PickModel.coverage?PickModel.coverage(it.data,chosen[idx]):{want:1,hit:1};
      if(!cov.hit){ thin++; return; }
      const blocks=PickModel.toBlocks(it.data, chosen[idx], poolsByLecture[idx]||{});
      if(!blocks.length){ thin++; return; }
      out[idx]=Object.assign({},out[idx],{blocks:blocks});
      applied++;
    });
    return {lectures:out, applied:applied, thin:thin};
  }

  function renderProgress(root, job){
    const box=root.querySelector('#genResult');
    if(!box) return;
    const total=job.total||0, done=job.done||0;
    const pct=total?Math.round(done/total*100):0;
    const bad=(job.items||[]).filter(function(it){ return it.status==='error'||it.status==='skipped'; });
    const live=job.status==='queued'||job.status==='running';
    const state=job.status==='queued'?'排队中':(job.status==='running'?'生成中':(job.status==='done'?'已完成':(job.cancelled?'已停止':'提前结束')));
    setTitle(done,total);
    /* 全自动链路：把作业进度镜像到顶部状态条上，老师不点开结果区也看得到 */
    if(autoState.mode){
      autoState.job={done:done,total:total,status:job.status};
      paintAutoBar(root);
    }
    box.innerHTML=`
      <div class="card mt20">
        <div class="card-head"><div><div class="card-title">整册生成 ${done}/${total} 讲</div>
          <div class="card-sub">${Utils.esc(state)} · 已用 ¥${(job.cost||0).toFixed(4)} · ${Math.round((job.elapsedMs||0)/1000)} 秒 · 可以关页面，回来点一次「生成整册讲义」接着用这批结果</div></div>
          ${live?`<button class="btn btn-sm" id="jobStop" type="button">停止生成</button>`:''}
        </div>
        <div class="card-pad">
          <div style="height:8px;background:var(--line,#e6e6e6);border-radius:4px;overflow:hidden">
            <div style="height:100%;width:${pct}%;background:var(--brand,#2b6cb0);transition:width .3s"></div>
          </div>
          ${bad.length?`<div class="notice notice-warn small mt12"><div>${bad.slice(0,6).map(function(it){ return Utils.esc((it.title||it.id)+'：'+(it.status==='error'?'模型没给可用结构':'没跑到')+(it.error?'（'+it.error+'）':'')); }).join('<br>')}${bad.length>6?`<br>… 还有 ${bad.length-6} 讲`:''}</div></div>`:''}
          <div class="small muted mt12">失败的讲次不会留空：最终用规则结构补全，讲义照样完整。${live?'　停止只会停掉还没跑的讲次，已出的全部保留。':''}</div>
        </div>
      </div>`;
    const stop=box.querySelector('#jobStop');
    if(stop) stop.onclick=function(){
      cancelWanted=true;
      stop.disabled=true;
      stop.textContent='停止中…';
      const sub=box.querySelector('.card-sub');
      if(sub) sub.textContent='正在停下：当前这一讲跑完就收工，已出的讲次保留。';
    };
  }

  /* 整册：交给服务端队列，逐讲落盘，前端只轮询 */
  async function refineByJob(root, jobs, chosen, lectures, poolsByLecture, opts){
    opts=opts||{};
    const items=jobs.map(function(j){ return {id:'L'+j.i, title:chosen[j.i].title, payload:j.body}; });
    const sig=selSig(chosen);
    let job=null;

    /* 上次那份要是还认得出（同一次勾选），就别重新发：
       还在跑 → 接着看；跑完了还没用 → 直接取；停了但还有没跑的 → 续跑，不重复扣费 */
    const saved=readJob();
    if(saved&&saved.id){
      const s=await PickModel.jobStatus(saved.id);
      const sameSel=s.ok&&s.job&&s.job.total===items.length&&(!saved.sig||saved.sig===sig);
      if(sameSel){
        if(s.job.status==='queued'||s.job.status==='running'||s.job.status==='done'){
          job=s.job;
        }else if(s.job.status==='stopped'&&(s.job.skipped||s.job.failed)){
          const r=await PickModel.jobResume(saved.id);
          if(r.ok&&r.job) job=r.job;
        }
      }
      if(!job) clearJob();
    }
    if(!job){
      const c=await PickModel.jobCreate(items);
      if(!c.ok) return {down:!!c.down, error:c.down?'':(c.reason||'创建失败')};
      job=c.job;
      saveJob(job.id,sig);
    }

    const id=job.id;
    cancelWanted=false;
    renderProgress(root, job);
    let guard=0, asked=false, askedAt=0, timedOut=false;
    while(job.status==='queued'||job.status==='running'){
      await sleep(pollMs());
      if(++guard>720){     /* 兜底：避免页面无限轮询 */
        clearTitle();
        const g=applyJob(job,chosen,lectures,poolsByLecture);
        return {job:job, lectures:g.lectures, applied:0, thin:g.thin, error:'轮询超时'};
      }
      /* 全自动链路给了截止时间：到点就不再等，已出的结果照收，剩下的走规则结构 */
      if(opts.deadline && Date.now()>opts.deadline){
        timedOut=true;
        await PickModel.jobCancel(id);
        break;
      }
      const s=await PickModel.jobStatus(id);
      if(!s.ok){
        clearTitle();
        const g=applyJob(job,chosen,lectures,poolsByLecture);
        return {job:job, lectures:g.lectures, applied:g.applied, thin:g.thin,
                error:'轮询中断（'+(s.reason||'')+'），已完成的部分已保留'};
      }
      job=s.job;
      renderProgress(root, job);
      if(cancelWanted&&!asked){
        asked=true; askedAt=Date.now();
        await PickModel.jobCancel(id);
      }
      /* 停止请求已生效但服务端卡在一条长请求上：最多再等 90 秒，之后按现状收尾 */
      if(asked&&Date.now()-askedAt>90000) break;
    }
    clearTitle();
    /* 跑完的作业用完就解绑；还没跑完的保留 id，下次点生成能续上、不重复扣费 */
    if(job.status==='done') clearJob();
    const a=applyJob(job, chosen, lectures, poolsByLecture);
    return {job:job, lectures:a.lectures, applied:a.applied, thin:a.thin, cancelled:cancelWanted, timedOut:timedOut};
  }

  /* ---------- 「上次那册还在后台」横幅 ----------
     老师关页面不拦（beforeunload 弹窗最让人烦，而且服务端本来就在跑）。
     正确做法是：一打开页面就知道上次那册在哪、跑到第几讲、能不能接着用。 */
  let bannerChecked=false;
  function bannerEl(root){ return root.querySelector('#jobBanner'); }

  function paintBanner(root, job){
    const box=bannerEl(root);
    if(!box) return;
    if(!job){ box.innerHTML=''; return; }
    const live=job.status==='queued'||job.status==='running';
    const total=job.total||0, done=job.done||0;
    const stoppedHalf=(job.status==='stopped'&&((job.skipped||0)+(job.failed||0))>0);
    const what=live
      ? `上次那册还在后台生成：${done}/${total} 讲 · 已用 ¥${(job.cost||0).toFixed(4)}`
      : (job.cancelled
          ? `上次那册已停止：跑完 ${job.ok||0}/${total} 讲，剩下的讲按规则结构补`
          : (job.status==='done'
              ? `上次生成已完成：${total}/${total} 讲，结果还没用上`
              : `上次那册提前结束（${job.ok||0}/${total} 讲）：${job.note||''}`));
    /* 停了但有没跑的讲次 → 按钮是「继续生成剩 N 讲」，不是「重来一遍」 */
    const left=total-(job.ok||0)-((job.status==='done')?0:0);
    const resumeLabel=live?'看进度':(stoppedHalf?`继续生成剩 ${Math.max(1,(job.skipped||0)+(job.failed||0))} 讲`:'取这批结果');
    box.innerHTML=`
      <div class="notice small mt16" id="jobBannerBox">
        <div class="row spread" style="gap:12px;flex-wrap:wrap">
          <div>${Utils.esc(what)}</div>
          <div class="row" style="gap:8px">
            <button class="btn btn-sm" id="bnDrop" type="button">${live?'不看了':'丢弃'}</button>
            ${live?'<button class="btn btn-sm" id="bnStop" type="button">停止</button>':''}
            <button class="btn btn-primary btn-sm" id="bnResume" type="button">${Utils.esc(resumeLabel)}</button>
          </div>
        </div>
      </div>`;
    const resume=box.querySelector('#bnResume');
    if(resume) resume.onclick=function(){
      const cur=readJob();
      saveJob(job.id,(cur&&cur.id===job.id)?cur.sig:'');
      const g=root.querySelector('#genBtn');
      if(g) g.click();
    };
    /* 停止后要盯到真的停下：服务端可能还在跑当前这一讲 */
    const stop=box.querySelector('#bnStop');
    if(stop) stop.onclick=async function(){
      stop.disabled=true; stop.textContent='停止中…';
      const r=await PickModel.jobCancel(job.id);
      if(!r.ok){ Utils.toast('停止失败：'+(r.reason||'未知'),'err'); stop.disabled=false; stop.textContent='停止'; return; }
      paintBanner(root, r.job);
      const t0=Date.now();
      while(Date.now()-t0<120000){
        await sleep(2000);
        const s=await PickModel.jobStatus(job.id);
        if(!s.ok){ break; }
        paintBanner(root, s.job);
        if(s.job.status!=='queued'&&s.job.status!=='running') break;
      }
    };
    const drop=box.querySelector('#bnDrop');
    if(drop) drop.onclick=function(){ clearJob(); paintBanner(root,null); };
  }

  async function refreshBanner(root){
    if(bannerChecked) return;                      /* 每次渲染只查一次，勾选别再打请求 */
    if(!window.PickModel||!PickModel.enabled()) return;
    bannerChecked=true;
    const saved=readJob();
    const s=await PickModel.jobStatus((saved&&saved.id)||'');
    if(!s.ok||!s.job) return;
    const j=s.job;
    /* 昨天的作业不再提；已经用完的（本地 id 已清）也不再打扰 */
    if(Date.now()/1000-(j.created||0)>86400) return;
    if(j.status==='done'&&!saved) return;
    if(j.status==='stopped'&&j.cancelled&&!(j.skipped||j.failed)) return;
    paintBanner(root, j);
  }

  /* ---------- 全自动链路（零操作） ----------
     目标：老师打开这一页，不选册、不选章、不点「生成」，讲义就已经在讲义库里。

     做法不是删掉按钮，而是在它前面接一条自动流水线，并且只在老师「选了全自动」时才开：
       ① 确定大纲：沿用上次/默认教材的讲次与模块结构；这一册没大纲就换一册，再没有就按章现拼
       ② 挑题：PickModel 走服务端作业（并发/续跑/可停），一讲失败不影响别讲
       ③ 生成讲义块并落盘：仍走 generate()，规则结果一直握在手里，模型只是「重排」

     默认开：老师的原话是「不需要管什么就能生成讲义」，所以进这一页就自动跑，
       不要求先勾一次开关再去点生成。
       花钱的闸不在「要不要开」，在「开几次」——同一册同一天只跑一次（见 AUTOLOG_KEY），
       跑过就只出规则版，不再调模型；老师想彻底关掉就用 ?auto=0 或取消勾选，
       这时会记 '0'，以后都按手动处理。
     */
  const AUTO_KEY='siyue.builder.auto';          // '1' 强制开 / '0' 老师主动关过 / 无记录 = 默认开
  const AUTOLOG_KEY='siyue.builder.autolog';    // {day,sig,handoutId,title}：今天这一册跑过没有
  const DEADLINE_MS=8*60*1000;                  // 挑题最长等 8 分钟，超时用规则结构收尾
  let autoState={mode:false,mounted:false,running:false,step:'',note:'',degraded:'',error:'',job:null};
  let autoOutline=null;                         // 大纲是现拼的（Seed 里没这本）时留着给手动按钮用

  function urlAuto(){
    const q=(location.search||'')+' '+(location.hash||'');
    return /(?:^|[?&#/])auto=(?:1|on|true|yes)(?:[&#\s]|$)/i.test(q);
  }
  function urlAutoOff(){
    const q=(location.search||'')+' '+(location.hash||'');
    return /(?:^|[?&#/])auto=(?:0|off|false|no)(?:[&#\s]|$)/i.test(q);
  }
  function autoMode(){
    if(urlAuto()) return true;
    if(urlAutoOff()) return false;
    try{
      // 只有老师显式关过才停；没记录时默认开，进来就出讲义
      return localStorage.getItem(AUTO_KEY)!=='0';
    }catch(e){ return true; }
  }
  function today(){ const d=new Date(); return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate(); }
  /* 挑题最多等多久：默认 8 分钟；?budget=秒 可以调（一册特别大或想早点拿到规则版时用）。
     到点就把作业停掉，已出的模型结果照收，剩下的走规则结构——不会把页面挂在等模型上。 */
  function budgetMs(){
    const m=/(?:^|[?&#])budget=(\d{1,4})/.exec((location.search||'')+' '+(location.hash||''));
    const sec=m?parseInt(m[1],10):0;
    if(!sec) return DEADLINE_MS;
    return Math.min(Math.max(sec,20)*1000,30*60*1000);
  }
  function readAutoLog(){
    try{ const o=JSON.parse(localStorage.getItem(AUTOLOG_KEY)||'null'); return (o&&o.day)?o:null; }catch(e){ return null; }
  }
  function writeAutoLog(o){ try{ localStorage.setItem(AUTOLOG_KEY,JSON.stringify(o)); }catch(e){} }

  function paintAutoBar(root){
    const box=root&&root.querySelector('#autoBar');
    if(!box) return;
    if(!autoState.mode){ box.innerHTML=''; return; }
    const j=autoState.job;
    const live=!!(j&&(j.status==='queued'||j.status==='running'));
    const pct=j&&j.total?Math.round((j.done||0)/j.total*100):(autoState.running?8:100);
    const head=live?('模型挑题 '+(j.done||0)+'/'+j.total+' 讲')
                   :(autoState.note||(autoState.running?('正在'+(autoState.step||'准备')+'…'):'已就绪，打开这一页就自动生成'));
    const color=autoState.error?'#c0392b':(autoState.degraded?'#b7791f':'var(--brand,#2b6cb0)');
    box.innerHTML=`
      <div class="notice small mt16" id="autoBarBox">
        <div class="row spread" style="gap:12px;flex-wrap:wrap;align-items:center">
          <div>
            <b>全自动</b> · ${Utils.esc(head)}
            ${autoState.degraded?`<span style="color:#b7791f"> · 已降级为规则挑题（${Utils.esc(autoState.degraded)}）</span>`:''}
          </div>
          <div class="row" style="gap:8px">
            ${live?'<button class="btn btn-sm" id="autoStop" type="button">停止挑题</button>':''}
            ${autoState.lastHandout?'<button class="btn btn-sm" id="autoOpen" type="button">打开讲义编辑</button>':''}
            <button class="btn btn-sm" id="autoOff" type="button">关闭全自动</button>
          </div>
        </div>
        <div style="height:4px;background:var(--line,#e6e6e6);border-radius:2px;overflow:hidden;margin-top:8px">
          <div style="height:100%;width:${pct}%;background:${color};transition:width .4s"></div>
        </div>
        <div class="small muted" style="margin-top:8px">不用点任何按钮：大纲 → 挑题 → 生成讲义块 → 存进讲义库。过程中可以先去别的页面，回来接着看。</div>
      </div>`;
    const stop=box.querySelector('#autoStop');
    if(stop) stop.onclick=function(){
      cancelWanted=true; autoState.stopWanted=true;
      autoState.note='正在停止：当前这一讲跑完就收工，已出的保留';
      paintAutoBar(root);
    };
    const open=box.querySelector('#autoOpen');
    if(open) open.onclick=function(){ App.navigate('editor',{handoutId:autoState.lastHandout}); };
    const off=box.querySelector('#autoOff');
    if(off) off.onclick=function(){
      autoState.mode=false;
      /* 正在跑的时候关掉：同时把这一轮停掉，别在看不见的地方继续花钱 */
      if(autoState.running) cancelWanted=true;
      try{ localStorage.setItem(AUTO_KEY,'0'); }catch(e){}
      const ck=root.querySelector('#autoCk'); if(ck) ck.checked=false;
      paintAutoBar(root);
    };
  }

  /* 大纲从哪来：先认当前/上次那册，认不出来就换一册有大纲的，最后按章现拼一份 */
  function outlineFallback(){
    const eds=editions();
    for(let i=0;i<eds.length;i++){
      const gs=gradesOf(eds[i]);
      for(let j=0;j<gs.length;j++){
        const ts=termsOf(eds[i],gs[j]);
        for(let k=0;k<ts.length;k++){
          const t=Seed.findTextbook(eds[i],gs[j],ts[k]);
          if(t&&(t.lectures||[]).length) return {edition:eds[i],grade:gs[j],term:ts[k],t:t};
        }
      }
    }
    return null;
  }
  function synthOutline(){
    const gradeSel=sel.grade;
    const chs=(Curriculum.chapters||[]).filter(function(c){ return !gradeSel||c.grade===gradeSel; });
    const use=(chs.length?chs:(Curriculum.chapters||[])).slice(0,10);
    const lectures=use.map(function(c,i){
      const mods=Curriculum.modulesOf(c.id).slice(0,3).map(function(m){ return m.id; });
      return {no:i+1,title:c.name,modules:mods};
    }).filter(function(l){ return l.modules.length; });
    if(!lectures.length) return null;
    return {id:'auto-'+gradeSel+'-'+(sel.term||''),edition:sel.edition||'人教版',grade:gradeSel,
            term:sel.term||'上学期',subject:'数学',stage:'初中',lectures:lectures};
  }
  function planFrom(t){
    planId=t.id;
    plan=(t.lectures||[]).map(function(l){
      return {no:l.no,title:l.title,included:true,
              mods:(l.modules||[]).map(blank),practice:DEF.practice,consolidate:DEF.consolidate};
    });
  }
  function ensureOutline(root){
    const t=normalize();
    if(t&&plan.length&&plan.some(function(p){ return p.mods.length; })) return {t:t,changed:false};
    const fb=outlineFallback();
    if(fb){
      sel.edition=fb.edition; sel.grade=fb.grade; sel.term=fb.term;
      planId=null; plan=[]; saveSel(); syncPlan();
      if(plan.length){
        autoState.note='已自动选用 '+(fb.t.edition||fb.edition)+' · '+(fb.t.grade||fb.grade)+' · '+(fb.t.term||fb.term);
        return {t:fb.t,changed:true};
      }
    }
    const syn=synthOutline();
    if(syn){
      planFrom(syn); autoOutline=syn;
      autoState.note='Seed 里没有这一册的大纲，已按当前年级的章节自动拼出 '+plan.length+' 讲';
      return {t:syn,changed:true};
    }
    return {t:null,changed:false};
  }

  async function autoRun(root){
    if(autoState.running||!autoState.mode) return;
    autoState.running=true; autoState.degraded=''; autoState.error='';
    autoState.job=null; autoState.note='';
    const setStep=function(s){ autoState.step=s; autoState.note='正在'+s; paintAutoBar(root); };
    paintAutoBar(root);
    try{
      setStep('确定大纲');
      const o=ensureOutline(root);
      if(!o.t){
        autoState.error='没有可用大纲';
        autoState.note='没找到可用教材大纲，已停在手动模式：请选一个教材版本再点生成。';
        return;
      }
      if(o.changed){ render(root); }          /* 换册/拼册后把下拉与讲次表刷新一遍 */
      const t=o.t;
      const chosen=plan.filter(function(p){ return p.included&&p.mods.length; });
      if(!chosen.length){
        autoState.error='这一册没有题目模块';
        autoState.note='这一册的讲次没配上题目模块，已停手：请手动补模块再点生成。';
        return;
      }
      /* 今天同一册已经自动跑过：直接用上次那本，不再花一次模型钱 */
      const sig=selSig(chosen);
      const prev=readAutoLog();
      if(prev&&prev.day===today()&&prev.sig===sig&&prev.handoutId){
        autoState.lastHandout=prev.handoutId;
        autoState.note='今天已经生成过这一册（不重复调用模型）：'+(prev.title||'');
        return;
      }
      setStep('挑题');
      const g=await generate(root,t,{auto:true,step:setStep,deadline:Date.now()+budgetMs()});
      if(!g||!g.handoutId){
        autoState.error='没落盘';
        autoState.note='生成没落盘（讲次或模块没配全），可手动点「生成整册讲义」再试。';
        return;
      }
      autoState.degraded=g.degraded||'';
      autoState.lastHandout=g.handoutId;
      autoState.note='已生成：'+g.title+'（'+g.lessons+' 讲 / '+g.total+' 题）';
      writeAutoLog({day:today(),sig:sig,handoutId:g.handoutId,title:g.title});
    }catch(e){
      autoState.error=(e&&e.message)||String(e);
      autoState.note='自动生成中断：'+autoState.error+'（可以手动点「生成整册讲义」再试）';
    }finally{
      autoState.running=false;
      autoState.job=null;          /* 收尾后别再显示「停止挑题」 */
      paintAutoBar(root);
    }
  }

  function bindAuto(root){
    const ck=root&&root.querySelector('#autoCk');
    if(ck) ck.onchange=function(){
      autoState.mode=ck.checked;
      try{ localStorage.setItem(AUTO_KEY,ck.checked?'1':'0'); }catch(e){}
      if(ck.checked){ autoRun(root); }
      else { if(autoState.running) cancelWanted=true; paintAutoBar(root); }
    };
    if(!autoState.mounted){
      autoState.mounted=true;
      if(urlAuto()){ try{ localStorage.setItem(AUTO_KEY,'1'); }catch(e){} }
      autoState.mode=autoMode();
      paintAutoBar(root);
      if(autoState.mode) autoRun(root);
      return;
    }
    if(autoState.mode) paintAutoBar(root);
  }

  /* ---------- 生成结果区（留在此页，方便核对真题/生成题比例） ---------- */
  function renderResult(root){
    const box=root.querySelector('#genResult');
    if(!box) return;
    if(!lastGen){ box.innerHTML=''; return; }
    const g=lastGen;
    box.innerHTML=`
      <div class="card mt20" id="genResultCard">
        <div class="card-head"><div><div class="card-title">上次生成结果</div>
          <div class="card-sub">${Utils.esc(g.title||'（未写入）')} · ${g.lessons} 讲 / ${g.total} 题 · 用时 ${g.ms} ms</div></div>
          ${g.handoutId?`<button class="btn btn-primary btn-sm" id="openEditor">打开讲义编辑</button>`:''}</div>
        <div class="card-pad">
          <div class="row" style="gap:22px;flex-wrap:wrap">
            <span class="small">真题 <b class="up" id="cntSplitGen">${g.split}</b> 道${g.sim?'<span class="muted">（其中相似度兜底 '+g.sim+'）</span>':''}</span>
            <span class="small">生成 <b class="up" id="cntQGen">${g.gen}</b> 道</span>
            <span class="small muted">优先题源：${Utils.esc(preferLabel(g.prefer))}</span>
          </div>
          ${g.rows.length?`<div class="table-scroll mt12"><table class="table">
            <thead><tr><th style="width:56%">讲次</th><th>题量</th><th>真题</th><th>生成</th></tr></thead>
            <tbody>${g.rows.map(function(r){ return `<tr><td class="small">${Utils.esc(r.title)}</td><td class="small">${r.q}</td><td class="small">${r.split}</td><td class="small">${r.gen}</td></tr>`; }).join('')}</tbody>
          </table></div>`:''}
          ${g.notes.length?`<div class="notice notice-warn small mt12"><div>${g.notes.map(function(n){ return Utils.esc(n); }).join('<br>')}</div></div>`:''}
        </div>
      </div>`;
    const b=box.querySelector('#openEditor');
    if(b) b.onclick=function(){ App.navigate('editor',{handoutId:g.handoutId}); };
  }

  Modules.builder={render};
})();
