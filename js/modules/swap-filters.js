/* 编辑器的筛选换题模式。默认推荐、原题预览与替换仍由 editor / SwapDrawer 管理。 */
(function(){
  'use strict';
  const SIZE=16;
  const editions={'人教版':'初中','人教A版':'高中'}; // 与 QBank.build 和公共题库模板导出一致
  const chapters=Curriculum.chapters;
  const norm=value=>String(value??'').trim().toLowerCase();
  const knowledgeOf=(q, split)=>split
    ? (Store.splitTag?.(q.id)?.kps || (q.tagMeta?.src==='manual' ? q.knowledgePoints : [])) || []
    : q.knowledgePoints || [];

  async function search(f, page){
    const split=f.source==='split';
    const online=!!window.Real?.teachingBankReady();
    const stage=!split ? editions[f.edition] : '';
    const chapter=!split ? f.chapter : '';
    const difficulty=!split ? f.difficulty : '';
    const kp=norm(f.point);
    const matches=q=>(split || ((!f.edition || q.edition===f.edition) && (!chapter || q.chapter===chapter)))
      && (!kp || knowledgeOf(q,split).some(p=>norm(p).includes(kp)));
    const base={grade:f.grade,type:f.type,page,size:SIZE};
    if(online){
      // 本教师确认的真题标签不一定在公共检索索引中，不能拿它做服务端关键词。
      const {items,total}=await Real.publicBank({...base, q:f.keyword || (split?'':f.point),
        subject:split?f.subject:'', stage,chapter,difficulty,
        source:split?'teaching-handout':'teaching-template'});
      const list=items.filter(matches);
      // 线上候选只用接口返回的结果；本地拆题索引仅供 Store 按 id 解析引用。
      if(split && list.some(q=>/^s\d+$/.test(q.id)) && window.SplitBank && !SplitBank.isLoaded()){
        await SplitBank.ensure().catch(()=>{}); // 索引加载失败时仍显示原候选，但不可换入
      }
      return {list,total,partial:!!(kp||f.edition)};
    }
    if(split){
      await SplitBank.ensure();
      // 先按原有 OCR 搜索，再检验整个匹配集的人工知识点，最后分页。
      const result=SplitBank.query({...base,kw:f.keyword,subject:f.subject,
        ...(kp ? {page:1,size:SplitBank.all().length || 1} : {})});
      if(!kp) return result;
      const list=result.list.filter(matches);
      return {list:list.slice((page-1)*SIZE,page*SIZE),total:list.length};
    }
    // QBank 的编号分支会绕过部分维度；该分支也再核对年级。
    const result=QBank.queryGen({...base,kw:f.keyword,chapter,stage,diff:difficulty});
    const idLookup=/^Q\d{1,6}$/.test(f.keyword);
    const list=result.list.filter(q=>matches(q) && (!idLookup || !f.grade || q.grade===f.grade));
    return {list,total:idLookup?list.length:result.total,partial:!idLookup && !!kp};
  }

  function mount(panel){
    const old=panel.querySelector('#recoList');
    const tabs=panel.querySelector('#recoSrc');
    if(!old || !tabs || panel.querySelector('.swap-filter-mode')) return;
    const searchBar=panel.querySelector('.reco-search');
    const area=document.createElement('details');
    area.className='swap-filter-mode';
    area.innerHTML=`
      <summary>筛选换题</summary>
      <div class="swap-filter-scroll">
        <form class="swap-filter-form">
          <label class="swap-filter-wide">要替换的原题<select class="select" name="target" required></select></label>
          <label class="swap-filter-wide">搜索题目<input class="input" name="keyword" maxlength="180" placeholder="题干关键词或题号"></label>
          <label data-template>教材版本<select class="select" name="edition">
            <option value="">不限版本</option><option>人教版</option><option>人教A版</option></select></label>
          <label data-template>教材章节<select class="select" name="chapter"></select></label>
          <label>题型<select class="select" name="type"><option value="">不限题型</option></select></label>
          <label>年级<select class="select" name="grade"><option value="">不限年级</option></select></label>
          <label data-template>难度<select class="select" name="difficulty"><option value="">不限难度</option></select></label>
          <label data-handout>学科<select class="select" name="subject"><option value="">不限学科</option></select></label>
          <label>知识点<input class="input" name="point" maxlength="180" placeholder="按题库标签匹配"></label>
          <div class="swap-filter-actions swap-filter-wide">
            <button class="btn btn-primary" type="submit" aria-label="搜索候选">搜索候选</button>
            <button class="btn" type="reset" aria-label="清除筛选">清除筛选</button>
          </div>
        </form>
        <p class="small muted swap-filter-meta"></p>
        <p class="small muted swap-filter-status" role="status" aria-live="polite"></p>
        <div class="swap-filter-results"></div>
        <div class="swap-filter-actions swap-filter-pages" hidden>
          <button class="btn" type="button" data-page="-1" aria-label="上一页">上一页</button>
          <button class="btn" type="button" data-page="1" aria-label="下一页">下一页</button>
        </div>
      </div>`;
    old.before(area);
    const form=area.querySelector('form');
    const field=n=>form.elements.namedItem(n);
    const status=area.querySelector('[role=status]');
    const results=area.querySelector('.swap-filter-results');
    const meta=area.querySelector('.swap-filter-meta');
    const pages=area.querySelector('.swap-filter-pages');
    const scroll=area.querySelector('.swap-filter-scroll');
    const modes=()=>tabs.querySelector('.reco-tab.on')?.dataset.src || 'split';
    const id=()=>document.getElementById('handoutSel')?.value;
    const option=(select,value,label=value)=>select.add(new Option(label,value));
    let targets=[], request=0, page=1, applied=null, initialized=false;
    for(const type of ['选择题','填空题','解答题']) option(field('type'),type);
    for(const grade of new Set(Seed.textbooks.map(t=>t.grade))) option(field('grade'),grade);
    for(const subject of ['数学','物理','化学','生物','英语','语文','地理','历史','道德与法治','科学']) option(field('subject'),subject);
    for(let d=1;d<=5;d++) option(field('difficulty'),d,Utils.diffText(d));

    function syncTargets(){
      const select=field('target');
      const previous=targets[Number(select.value)-1]?.node;
      targets=[];
      const handout=Store.handout(id());
      const seen=new Set();
      let index=0;
      for(const node of document.querySelectorAll('#editorBody .qblock[data-q]')){
        const {q:qid,lecture:lectureId,module:moduleId}=node.dataset;
        const key=JSON.stringify([lectureId,moduleId,qid]);
        const lecture=handout?.lectures.find(l=>l.id===lectureId);
        const block=lecture?.blocks.find(b=>b.module===moduleId);
        if(!block?.qids.includes(qid)||seen.has(key)) continue;
        seen.add(key);
        const num=node.querySelector('.qnum')?.textContent?.trim();
        const stem=(Store.question(qid)?.stem||'图题').replace(/\s+/g,' ').slice(0,48);
        targets.push({node, ctx:{handoutId:id(),lectureId,moduleId,qid},
          label:`${++index}. ${num?num+' · ':''}${stem}`});
      }
      select.replaceChildren(new Option('选择讲义中要换的题',''));
      for(const [i,t] of targets.entries()) option(select,i+1,t.label);
      const found=targets.findIndex(t=>t.node===previous);
      const active=targets.findIndex(t=>t.node.classList.contains('swapping'));
      select.value=String((found>=0?found:active)+1);
      if(select.value==='0') select.value='';
    }

    function syncChapters(){
      const select=field('chapter');
      const value=select.value;
      const stage=editions[field('edition').value];
      select.replaceChildren(new Option('不限章节',''));
      for(const c of chapters.filter(c=>!stage || c.stage===stage)){
        option(select,c.id,`${c.volume||c.grade} · 第${c.no}章 ${c.name}`);
      }
      if(Array.from(select.options).some(o=>o.value===value)) select.value=value;
    }

    function invalidate(message){
      request++;
      applied=null;
      results.replaceChildren();
      pages.hidden=true;
      status.textContent=message||'';
    }

    function syncSource(){
      const split=modes()==='split';
      for(const [attr,hidden] of [['data-template',split],['data-handout',!split]]){
        for(const el of form.querySelectorAll('['+attr+']')){
          el.hidden=hidden;
          el.querySelector('select').disabled=hidden;
        }
      }
      meta.textContent=split
        ? '讲义真题无可靠教材版本、章节或难度字段；知识点仅匹配人工确认标签，不使用规则自动打标。'
        : '教材版本和章节来自生成题目录；知识点按标签文字匹配。';
      syncChapters();
      invalidate('设置条件后搜索候选。');
    }

    async function run(nextPage){
      const current=applied;
      if(!current) return;
      const ticket=++request;
      results.replaceChildren();
      pages.hidden=true;
      status.textContent='正在搜索候选…';
      try{
        const response=await search(current,nextPage);
        if(ticket!==request || !area.isConnected || !area.open) return;
        const {list,total,partial}=response;
        page=nextPage;
        const max=Math.max(1,Math.ceil(total/SIZE));
        status.textContent=partial
          ? `第 ${page}/${max} 页 · 本页 ${list.length} 道符合筛选（${total} 道检索结果待逐页核对）`
          : `${total} 道匹配 · 第 ${page}/${max} 页`;
        if(!list.length){
          const empty=document.createElement('p');
          empty.textContent=partial && page<max?'本页没有符合条件的题，可继续翻页。':'本页没有符合条件的题。';
          results.append(empty);
        }
        const handout=Store.handout(current.target.handoutId);
        const usedIds=new Set(handout?.lectures.flatMap(l=>l.blocks.flatMap(b=>b.qids))||[]);
        for(const q of list){
          const card=document.createElement('article');
          card.className='swap-filter-card';
          const stem=document.createElement('p');
          stem.textContent=q.stem||'图题 · 题干未识别';
          card.append(stem);
          const tags=document.createElement('p');
          tags.className='small muted';
          tags.textContent=[q.type,q.edition,q.chapterName,
            current.source==='gen'&&q.difficulty?Utils.diffText(q.difficulty):'',
            ...knowledgeOf(q,current.source==='split')].filter(Boolean).join(' · ');
          card.append(tags);
          if(q.img){
            const zoom=document.createElement('button');
            zoom.type='button'; zoom.className='btn btn-sm';
            zoom.textContent='看原图'; zoom.setAttribute('aria-label','看原图'); zoom.dataset.zoom=q.imgSrc||q.img;
            // data-zoom 由编辑区既有的委托事件处理，共用原题预览。
            card.append(zoom);
          }
          const pick=document.createElement('button');
          pick.type='button'; pick.className='btn btn-sm btn-primary';
          pick.textContent='预览替换'; pick.setAttribute('aria-label','预览替换');
          const target=current.target;
          const block=Store.handout(target.handoutId)?.lectures.find(l=>l.id===target.lectureId)
            ?.blocks.find(b=>b.module===target.moduleId);
          const supported=!usedIds.has(q.id) && Store.question(q.id);
          pick.disabled=!supported;
          if(!supported){
            const reason=document.createElement('span');
            reason.className='small muted';
            reason.textContent=usedIds.has(q.id)?'讲义已用':'当前编辑器无法载入此题';
            card.append(reason);
          }
          pick.onclick=()=>{
            if(ticket!==request || id()!==target.handoutId || !block?.qids.includes(target.qid) ||
                Store.handout(target.handoutId)?.lectures.some(l=>l.blocks.some(b=>b.qids.includes(q.id)))) return;
            const existing=SwapCart.all().find(it=>it.qid===q.id);
            if(existing && Object.keys(target).some(k=>existing.ctx[k]!==target[k])){
              Utils.toast('此候选已用于另一道原题，请先从候选篮移除','err');
              return;
            }
            if(!existing) SwapCart.add(q,target,current.label);
            // 由现有候选篮处理预览、明确确认及讲义重画。
            const basket=panel.querySelector('#basketBtn');
            basket.classList.add('on');
            basket.querySelector('b').textContent=SwapCart.count();
            pick.focus({preventScroll:true});
            basket.click();
          };
          card.append(pick);
          results.append(card);
        }
        pages.hidden=max<=1;
        pages.firstElementChild.disabled=page<=1;
        pages.lastElementChild.disabled=page>=max;
      }catch(error){
        if(ticket===request && area.isConnected) status.textContent=error.message||'暂时无法读取候选题';
      }
    }

    area.addEventListener('toggle',()=>{
      panel.classList.toggle('swap-filter-open',area.open);
      if(!area.open){ invalidate(); return; }
      syncTargets();
      if(!initialized){
        field('keyword').value=panel.querySelector('#recoKw')?.value||'';
        for(const [name,sel] of [['grade','#fGrade'],['type','#fType'],['difficulty','#fDiff'],['subject','#fSubj']]){
          const value=panel.querySelector(sel)?.value;
          if(value && Array.from(field(name).options).some(o=>o.value===value)) field(name).value=value;
        }
        initialized=true;
      }
      syncSource();
    });
    tabs.addEventListener('click',e=>{
      if(area.open && e.target.closest('.reco-tab')) syncSource();
    });
    form.addEventListener('input',()=>{
      if(field('edition').value && field('chapter').value &&
          chapters.find(c=>c.id===field('chapter').value)?.stage!==editions[field('edition').value]){
        field('chapter').value='';
      }
      invalidate('条件已变化，请重新搜索。');
    });
    field('edition').addEventListener('change',syncChapters);
    form.addEventListener('reset',e=>{
      e.preventDefault();
      for(const el of form.elements){ if(el.name && el.name!=='target') el.value=''; }
      syncChapters();
      invalidate('筛选已清除，请重新搜索。');
      field('keyword').focus();
    });
    form.addEventListener('submit',e=>{
      e.preventDefault();
      const target=targets[Number(field('target').value)-1];
      if(!target || !target.node.isConnected || id()!==target.ctx.handoutId){
        syncTargets();
        invalidate('请选择讲义中要换的原题。');
        field('target').focus();
        return;
      }
      const filters=Object.fromEntries(new FormData(form));
      delete filters.target;
      applied={...filters,keyword:filters.keyword.trim(),point:filters.point.trim(),
        source:modes(),target:target.ctx,label:target.label};
      run(1);
    });
    pages.addEventListener('click',e=>{
      const b=e.target.closest('[data-page]');
      if(!b||b.disabled) return;
      scroll.scrollTop=0;
      area.scrollTop=0;
      run(page+Number(b.dataset.page));
      status.tabIndex=-1;
      status.focus({preventScroll:true});
    });
    // 搜索栏由原编辑器负责；只在独立筛选模式下收起，返回后原交互不变。
    if(searchBar) searchBar.classList.add('swap-default-search');
  }

  const host=document.querySelector('main')||document.body;
  function scan(){ const panel=document.getElementById('recoPanel'); if(panel) mount(panel); }
  const observer=new MutationObserver(changes=>{
    if(changes.some(change=>Array.from(change.addedNodes).some(node=>node.nodeType===1 &&
        (node.id==='recoPanel'||node.querySelector('#recoPanel'))))) scan();
  });
  observer.observe(host,{childList:true,subtree:true});
  scan();
})();
