/* ============ 应用入口 · 路由 ============ */
window.App = (function(){
  /* ---- 资源兜底 ----
     index.html 的 <head> 里已经挂了 js/a11y.js、css/a11y.css、css/print.css。
     其余 8 页（builder.html / editor.html …）是 build-pages.py 的产物，
     在重跑构建之前它们还没有这几个标签，所以这里按 app.js 自身路径补挂一次。
     已经挂过的页面（构建之后）这段自动空转，不会重复加载。 */
  const SELF = (document.currentScript && document.currentScript.src) || '';
  const BASE = SELF.replace(/js\/app\.js.*$/, '') || './';
  function ensureAssets(){
    if(window.A11y) return;
    try{
      if(!document.querySelector('link[href*="a11y.css"]')){
        const l=document.createElement('link'); l.rel='stylesheet'; l.href=BASE+'css/a11y.css';
        document.head.appendChild(l);
      }
      if(!document.querySelector('link[href*="print.css"]')){
        const p=document.createElement('link'); p.rel='stylesheet'; p.media='print'; p.href=BASE+'css/print.css';
        document.head.appendChild(p);
      }
      const s=document.createElement('script');
      s.src=BASE+'js/a11y.js';
      s.onload=function(){ if(window.A11y&&A11y.init) A11y.init(); };
      document.head.appendChild(s);
    }catch(e){}
  }
  /* 工作台已下线（进来默认是讲义库）；知识图谱并进题库页，成为「知识图谱与题库」 */
  const ROUTES = {
    handouts:{group:'概览', name:'讲义库'},
    builder:{group:'讲义生产', name:'自动组讲义'},
    editor:{group:'讲义生产', name:'讲义编辑'},
    templates:{group:'讲义生产', name:'教研室模板'},
    upload:{group:'讲义生产', name:'题目批量上传'},
    library:{group:'题库与智能', name:'知识图谱与题库'},
    tagger:{group:'题库与智能', name:'AI 打标'},
    model:{group:'题库与智能', name:'模型配置'},
    security:{group:'分发与安全', name:'水印与分发'}
  };
  let current='handouts';
  let draftLocked=false;
  // 模块间传递上下文（如从编辑器带题目去换题、生成讲义后直接打开）
  let ctx={};

  /* 每个页面是独立文档（index.html / builder.html …），这样批注工具可以在
     任意一页上独立标注，切换页面也不需要页内重渲染。跨页上下文用 sessionStorage 传递。 */
  function saveCtx(c){ try{ sessionStorage.setItem('tr_ctx',JSON.stringify(c||{})); }catch(e){} }
  function takeCtx(){
    try{
      const s=sessionStorage.getItem('tr_ctx');
      sessionStorage.removeItem('tr_ctx');
      return s?JSON.parse(s):{};
    }catch(e){ return {}; }
  }

  function navigate(route,context){
    if(!ROUTES[route]) route='handouts';
    if(context) ctx=context;
    if(route!==current){ saveCtx(ctx); location.href=route+'.html'; return; }
    render();
  }
  function setContext(c){ ctx=c||{}; }
  function getContext(){ return ctx; }

  function render(){
    if(current==='editor' && draftLocked) return;
    const meta=ROUTES[current]||ROUTES.handouts;
    document.getElementById('crumb-group').textContent=meta.group;
    document.getElementById('crumb-current').textContent=meta.name;
    Utils.qsa('.nav-item').forEach(a=>a.classList.toggle('active',a.dataset.route===current));
    const content=document.getElementById('content');
    const mod=window.Modules && window.Modules[current];
    if(mod && mod.render){ mod.render(content); }
    else content.innerHTML='<div class="empty"><div class="empty-ico">'+Icons.icon('dashboard')+'</div><div class="empty-title">模块加载失败</div></div>';
    /* 模块刚拼完 html，语义层补一（h1/h2、aria-label、th[scope]） */
    if(window.A11y && A11y.refresh) A11y.refresh();
    try{ document.dispatchEvent(new CustomEvent('siyue:rendered')); }catch(e){}
    window.scrollTo(0,0);
  }

  /* ============ 移动端适配 ============
     1) 侧栏在 ≤820px 变成抽屉：顶栏 ☰ 打开，点遮罩 / 选菜单 / Esc 关闭；
     2) 页面里的表格在手机上不再横向滑动，而是每行摊成「标签 + 值」的卡片。
        表格是各模块渲染出来的（有的还是局部重渲染，比如换页/筛选），
        所以用 MutationObserver 盯着 #content 和 #modal，重渲染后自动再摊一次。 */
  const MQ_PHONE = window.matchMedia('(max-width:820px)');
  /* 老一点的 iOS Safari 只有 addListener，没有 addEventListener */
  function onMQ(mq,fn){
    if(!mq) return;
    if(mq.addEventListener) mq.addEventListener('change',fn);
    else if(mq.addListener) mq.addListener(fn);
  }

  function initMobileNav(){
    const app=document.querySelector('.app');
    const btn=document.getElementById('navToggle');
    const mask=document.getElementById('navMask');
    const nav=document.getElementById('nav');
    if(!app||!btn||!nav) return;
    function setOpen(on){
      app.classList.toggle('nav-open',on);
      document.body.classList.toggle('nav-lock',on);
      btn.setAttribute('aria-expanded',on?'true':'false');
      btn.setAttribute('aria-label',on?'收起导航':'打开导航');
      if(mask) mask.hidden=!on;
    }
    btn.addEventListener('click',function(){ setOpen(!app.classList.contains('nav-open')); });
    if(mask) mask.addEventListener('click',function(){ setOpen(false); });
    Utils.on(nav,'click','.nav-item',function(){ setOpen(false); });
    document.addEventListener('keydown',function(e){ if(e.key==='Escape') setOpen(false); });
    onMQ(MQ_PHONE,function(e){ if(!e.matches) setOpen(false); });
    setOpen(false);

    /* 手机顶栏留给搜索框的宽度只有 200 上下，长占位文案会被切掉半个字 */
    const kb=document.getElementById('kbarInput');
    if(kb){
      const LONG=kb.placeholder, SHORT='搜索讲义、题目', TINY='搜索';
      const NARROW=window.matchMedia('(max-width:374px)');
      const sync=function(){
        kb.placeholder = NARROW.matches ? TINY : (MQ_PHONE.matches ? SHORT : LONG);
      };
      sync(); onMQ(MQ_PHONE,sync); onMQ(NARROW,sync);
    }
  }

  function stackTables(){
    const list=document.querySelectorAll('.content table.table, #modal table.table');
    Array.prototype.forEach.call(list,function(t){
      if(t.classList.contains('table-keep')) return;
      const ths=Array.prototype.map.call(t.querySelectorAll('thead tr:not([hidden]) th'),function(th){
        return (th.textContent||'').replace(/\s+/g,' ').trim();
      });
      t.classList.add('table-stack');
      Array.prototype.forEach.call(t.querySelectorAll('tbody tr'),function(tr){
        Array.prototype.forEach.call(tr.children,function(td,i){
          if(td.tagName!=='TD'&&td.tagName!=='TH') return;
          if(td.colSpan>1){ td.classList.add('td-wide'); td.removeAttribute('data-th'); return; }
          if(td.dataset.th===undefined) td.dataset.th=ths[i]||'';
          /* 只放一个勾选框的列（组讲义的「选这一讲」）在手机上飘到右上角，
             不要占掉一整行 */
          if(td.querySelector('input[type=checkbox]') && !td.textContent.trim()){
            td.classList.add('td-ck'); td.dataset.th='';
          }
          if(td.querySelector(':scope > .td-v')) return;
          /* 把内容包一层：标签用 ::before 定宽，值这一列才能正常换行（题干里有 div、tag 一堆行内块） */
          const v=document.createElement('div'); v.className='td-v';
          while(td.firstChild) v.appendChild(td.firstChild);
          td.appendChild(v);
        });
      });
    });
  }

  function unstackTables(){
    Array.prototype.forEach.call(document.querySelectorAll('table.table-stack'),function(t){
      t.classList.remove('table-stack');
      Array.prototype.forEach.call(t.querySelectorAll('td > .td-v'),function(v){
        const td=v.parentElement;
        while(v.firstChild) td.insertBefore(v.firstChild,v);
        td.removeChild(v);
        td.removeAttribute('data-th');
        td.classList.remove('td-wide');
      });
    });
  }

  function initTableStack(){
    const apply=function(){ if(MQ_PHONE.matches) stackTables(); else unstackTables(); };
    apply();
    let timer=null;
    const obs=new MutationObserver(function(){
      if(!MQ_PHONE.matches) return;
      clearTimeout(timer);
      timer=setTimeout(function(){ stackTables(); obs.takeRecords(); },40);
    });
    ['content','modal'].forEach(function(id){
      const el=document.getElementById(id);
      if(el) obs.observe(el,{childList:true,subtree:true});
    });
    onMQ(MQ_PHONE,apply);
  }

  async function boot(){
    if(window.Real){
      await Real.restore();
      try { Real.prepareWorkspace(); }
      catch(e) { alert("无法安全切换本地稿件，请检查浏览器存储空间后重试。本地稿件未清除。"); return; }
    }
    ensureAssets();
    const resourceLinks = [
      ['library','question-bank','library','原题与知识点组题']
    ];
    for (const [after,route,icon,label] of resourceLinks) {
      const link = document.createElement('a');
      link.className = 'nav-item';
      link.href = BASE + 'resources.html#' + route;
      link.innerHTML = '<span class="nav-ico" data-icon="'+icon+'"></span><span class="nav-label">'+label+'</span>';
      document.querySelector('#nav [data-route="'+after+'"]')?.after(link);
    }
    Icons.fillNav(document);
    /* 侧栏是真实链接（各页独立文档），保留浏览器默认跳转；
       没有 href 时（单页模式）才走页内路由 */
    Utils.on(document.getElementById('nav'),'click','.nav-item',function(e,node){
      if(node.getAttribute('href')) return;
      e.preventDefault(); navigate(node.dataset.route);
    });
    document.getElementById('helpBtn').addEventListener('click',showAbout);
    refreshUser();
    if(window.Search) Search.init();
    document.getElementById('modalMask').addEventListener('click',function(e){
      if(e.target===this) Utils.closeModal();
    });
    window.addEventListener('hashchange',function(){
      if (current==='editor' && new URL(location.href).searchParams.has('draft')) return;
      const h=location.hash.replace(/^#\/?/,'');
      if(h && ROUTES[h] && h!==current){ current=h; ctx={}; render(); }
    });
    /* 初始路由：页面自带的 __PAGE__ 优先，其次 hash */
    const page=window.__PAGE__||location.hash.replace(/^#\/?/,'');
    if(page && ROUTES[page]) current=page;
    ctx=takeCtx();
    const feature = !!document.querySelector('script[data-handout-drafts="v1"]');
    const draftKey = current === 'editor' ? new URL(location.href).searchParams.get('draft') : null;
    if (draftKey !== null) {
      draftLocked=true;
      // This document is an isolated cloud editor, even on errors. No fallback to the old writer.
      const target = document.getElementById('content');
      const problem = document.createElement('p');
      problem.setAttribute('role','status');
      problem.textContent = '正在读取单稿…';
      target.replaceChildren(problem);
      try {
        if (!feature) throw Error('单稿编辑暂未开放。');
        const {openDraftEditor} = await import('/miniapp/shared/draft-editor.mjs');
        await openDraftEditor({key:draftKey, owner:window.Real?.owner(), target,
          unmount: () => { draftLocked=true; Store.endDraft(); },
          mount: (payload, notify) => {
            Store.beginDraft(payload, notify);
            draftLocked=false;
            ctx = {handoutId:payload.id};
            render();
          }});

      } catch(e) {
        problem.textContent = e.message || '无法打开单稿。';
      }
    } else {
      render();
      if (window.DraftSync) DraftSync.boot();
      if (feature && window.Real?.owner()) {
        import('/miniapp/shared/draft-panel.mjs').then(({mountDraftPanel}) => {
          mountDraftPanel(document.getElementById('helpBtn'), Store, Real.owner());
        }).catch(() => Utils.toast('单稿备份暂不可用，原有同步不受影响', 'err'));
      }
    }
    initMobileNav();
    initTableStack();
  }

  function showAbout(){
    Utils.modal(`
      <div class="modal-h">使用说明</div>
      <div class="small muted" style="line-height:1.8">
        教研工作台把「组讲义 → 改讲义 → 分发」串成一条线，每个模块一页：<br><br>
        <b>① 自动组讲义</b> — 选教材版本后自动展开讲次与题目模块，一键生成框架<br>
        <b>② 我的讲义 / 讲义编辑</b> — 讲义按 PDF 式呈现，换题在本页内联完成，导出 PDF / Word<br>
        <b>③ 教研室模板</b> — 讲义版式模板（封面/页眉页脚/题目排布），一键套用到讲义<br>
        <b>④ 题目批量上传</b> — 拖入 Excel/Word，字段映射后批量入库，自动去重<br>
        <b>⑤ 知识图谱与题库</b> — 个人空间与公共库隔离，默认不强制共享<br>
        <b>⑥ AI 打标</b> — 大模型自动打标 + 人工抽检<br>
        <b>⑦ 水印与分发</b> — 隐写与数字指纹双通道水印，可提取溯源<br><br>
        数据保存在浏览器本地（localStorage），登录后与 siyuejn 工作台同步；换设备打开同一账号即接上。<br><br>
        顶栏搜索（<b>⌘K / Ctrl+K</b>）一次搜到讲义、题目、知识点与页面操作；<b>Esc</b> 关闭弹窗，<b>Tab</b> 在弹窗内循环。
      </div>
      <div class="row mt20"><button class="btn btn-primary" onclick="Utils.closeModal()">知道了</button></div>
    `);
  }

  /* 侧栏底部账号：显示真实登录人，点击登录 / 退出 */
  function refreshUser(){
    const chip=document.querySelector('.user-chip');
    if(!chip) return;
    const nameEl=chip.querySelector('span:not(.avatar)');
    const avEl=chip.querySelector('.avatar');
    const label=(window.Real&&Real.ready())?Real.label():'未登录';
    if(nameEl) nameEl.textContent=label;
    if(avEl){
      const u=window.Real&&Real.user();
      avEl.textContent=(u&&u.name)?u.name.slice(0,1):'未';
    }
    chip.style.cursor='pointer';
    chip.title='点击登录 / 切换账号';
    chip.onclick=account;
    if(window.A11y && A11y.syncAccount) A11y.syncAccount();
  }

  function account(){
    if(!window.Real){
      Utils.modal('<div class="modal-h">未接入账号服务</div>');
      return;
    }
    const u=Real.user();
    if(Real.ready()&&u){
      Utils.modal('<div class="modal-h">当前账号</div>'+
        '<div class="small" style="line-height:1.9">已登录：<b>'+Utils.esc(u.name||'')+'</b>（'+(u.role==='admin'?'管理员':'教研')+'）<br>与 siyuejn 工作台共用同一份登录态。</div>'+
        '<div class="row mt20" style="justify-content:flex-end;gap:8px"><button class="btn" onclick="Utils.closeModal()">关闭</button><button class="btn btn-danger" id="accOut">退出登录</button></div>');
      document.getElementById('accOut').onclick=async function(){
        try {
          await Real.logout();
          Utils.closeModal();
          location.reload();
        } catch(e) { Utils.toast((e&&e.message)||'退出失败，请重试', 'err'); }
      };
      return;
    }
    Utils.modal('<div class="modal-h">登录教研工作台</div>'+
      '<div class="small muted" style="margin-bottom:10px">用与 siyuejn 工作台相同的账号，登录后即可读取线上讲义库与题库。</div>'+
      '<label class="small">账号<input class="input" id="accName" autocomplete="username" style="width:100%;margin:4px 0 10px"></label>'+
      '<label class="small">密码<input class="input" id="accPass" type="password" autocomplete="current-password" style="width:100%;margin:4px 0"></label>'+
      '<div class="small" id="accErr" style="color:#c0392b;min-height:18px;margin-top:6px"></div>'+
      '<div class="row mt12" style="justify-content:flex-end;gap:8px"><button class="btn" onclick="Utils.closeModal()">取消</button><button class="btn btn-primary" id="accGo">登录</button></div>');
    const go=document.getElementById('accGo');
    const submit=async function(){
      const a=document.getElementById('accName').value.trim();
      const p=document.getElementById('accPass').value;
      const err=document.getElementById('accErr');
      if(!a||!p){ err.textContent='请填写账号与密码'; return; }
      go.disabled=true; go.textContent='登录中…';
      try{
        await Real.login(a,p);
        Utils.closeModal(); Utils.toast('已登录','ok');
        refreshUser(); render();
        /* 登录态从「匿名」变成「某老师」，草稿与线上讲义库都要按新身份重新对一遍。
           DraftSync 对外只有 boot() 一个入口（再调一次会叠加一条 45s 轮询），
           所以登录成功后整页重载一次最干净：boot 重新跑，模块数据也从线上取。 */
        if(window.DraftSync && DraftSync.boot){ setTimeout(function(){ location.reload(); },220); }
      }catch(e){
        err.textContent=(e&&e.message)||'登录失败';
        go.disabled=false; go.textContent='登录';
      }
    };
    go.onclick=submit;
    document.getElementById('accPass').addEventListener('keydown',function(e){ if(e.key==='Enter') submit(); });
  }

  return {boot,navigate,render,setContext,getContext,ROUTES,account,refreshUser,get current(){return current;}};
})();
window.Modules = {};
