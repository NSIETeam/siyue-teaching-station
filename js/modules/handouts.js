/* ============ 我的讲义 ============
   一个列表装两处来源：
     · 本机 —— 在浏览器里编辑中的稿子（Store，可改、可删、可分发）
     · 线上 —— siyuejn 上已上传的讲义（只读，点开在旧工作台处理）
   默认「全部」：两边合并、同名去重（以本机为准）、按更新时间倒序。
   每行有明确的来源标签，老师不用再猜「以哪个为准」。

   保留原有的新建 / 复制 / 删除 / 打开 / 分发逻辑与 Store 键名，只是把两套状态合成一套。
*/
(function(){
  let kw='', grade='', status='';
  let source=new URLSearchParams(location.search).get('source')==='shared'?'shared':'all';
  let rootEl=null;

  /* 线上库状态 */
  let livePage=1, liveKeyword='', liveItems=[], livePg={}, liveState='idle', liveErr='';
  let shared={state:'idle',items:[],page:1,total:0,pageSize:20,query:'',error:''};
  let sharedRequest=0;

  const SRC_NAME={all:'全部',local:'本机',online:'线上',shared:'共享讲义书架'};

  function qnOf(h){
    /* 题数一律按大纲里排的算（Store.blockCount），不然卡片上写着 40 题、打开只有 32 题 */
    return (window.Store && Store.handoutCount) ? Store.handoutCount(h)
      : (h.lectures||[]).reduce((a,l)=>a+(l.blocks||[]).reduce((b,bl)=>b+((bl.qids||[]).length),0),0);
  }
  function tplName(h){
    const s=Store.settings();
    const list=s.templates||[];
    const t=list.find(x=>x.id===h.template)||list.find(x=>x.id===s.defaultTemplate)||list[0];
    return {name:t?t.name:'标准讲义（单栏）', isDefault:!h.template};
  }
  function norm(s){ return String(s==null?'':s).replace(/\s+/g,' ').trim().toLowerCase(); }
  function hasFilter(){ return !!(kw.trim()||grade||status); }

  /* ---------- 本机 ---------- */
  function localFiltered(){
    const k=kw.trim().toLowerCase();
    return Store.handouts().filter(function(h){
      if(grade&&h.grade!==grade) return false;
      if(status&&h.status!==status) return false;
      if(k){
        const hay=(h.title+' '+h.grade+' '+Utils.statusLabel(h.status)).toLowerCase();
        if(hay.indexOf(k)<0) return false;
      }
      return true;
    }).sort((a,b)=>(b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0));
  }
  function localRow(h){
    const t=tplName(h);
    return {
      kind:'local', id:h.id, title:h.title, grade:h.grade||'—',
      cnt:(h.lectures||[]).length+' 讲 / '+qnOf(h)+' 题',
      tpl:t.name+(t.isDefault?' · 默认':''),
      status:h.status, ts:h.updatedAt||h.createdAt||0,
      time:Utils.fmtDate(h.updatedAt||h.createdAt||Date.now())
    };
  }

  /* ---------- 线上 ---------- */
  function onlineFiltered(){
    const k=kw.trim().toLowerCase();
    return liveItems.filter(function(it){
      if(!k) return true;
      const hay=((it.fileName||'')+' '+(it.staffName||'')+' '+(it.className||'')).toLowerCase();
      return hay.indexOf(k)>=0;
    });
  }
  function onlineRow(it){
    const ts=Number(it.updatedAt||it.updated_at||it.mtime||0)||Date.parse(it.createdAt)||0;
    return {
      kind:'online', openUrl:it.openUrl||'', title:it.fileName||'未命名',
      staff:it.staffName||'', grade:'—',
      cnt:(it.lectureCount||0)+' 讲 / '+(it.questionCount||0)+' 题',
      tpl:'—', status:it.status||'', ts:ts,
      time: ts?Utils.fmtDate(ts):'—'
    };
  }

  /* ---------- 合并 ---------- */
  function merged(){
    const local=localFiltered().map(localRow);
    let online=[];
    if(source!=='local'){
      let items=onlineFiltered();
      if(source==='all'){
        /* 只在「全部」里去重：同名以本机为准，避免同一份讲义出现两次 */
        const seen={};
        local.forEach(r=>{ seen[norm(r.title)]=1; });
        items=items.filter(it=>!seen[norm(it.fileName)]);
      }
      online=items.map(onlineRow);
    }
    const list = source==='local' ? local : (source==='online' ? online : local.concat(online));
    /* 统一按更新时间倒序；线上条目没有时间戳时留在末尾（稳定排序） */
    list.sort((a,b)=>(b.ts||0)-(a.ts||0));
    return {list:list, localCount:local.length, onlineCount:online.length, localAll:Store.handouts().length};
  }

  function srcTag(kind){
    return kind==='online'
      ? '<span class="tag tag-blue">线上</span>'
      : '<span class="tag">本机</span>';
  }

  function emptyBlock(title,desc,acts){
    return `<tr><td colspan="${source==='shared'?7:8}"><div class="empty">
      <div class="empty-ico">${Icons.icon('book')}</div>
      <div class="empty-title">${title}</div>
      ${desc?`<div class="empty-desc">${desc}</div>`:''}
      ${acts?`<div class="row" style="justify-content:center;gap:8px;margin-top:14px">${acts}</div>`:''}
    </div></td></tr>`;
  }

  function sharedRows(){
    if(shared.state==='loading') return emptyBlock('正在读取共享讲义…');
    if(shared.state==='nologin') return emptyBlock('登录后查看共享讲义','','<button class="btn btn-sm" data-act="login">登录</button>');
    if(shared.state==='error') return emptyBlock('共享讲义读取失败',Utils.esc(shared.error),'<button class="btn btn-sm" data-act="retry">重试</button>');
    if(!shared.items.length) return emptyBlock(shared.query?'没有符合条件的共享讲义':'暂无共享讲义');
    const scope={archive:'原稿',material:'课程讲义',book:'合订讲义',handout:'单讲讲义',file:'原稿',mine:'我的编稿'};
    return shared.items.map(item=>{
      const href='resources.html#module-library?'+new URLSearchParams({book:item.id,collection:'all',from:'handouts'});
      return `<tr>
        <td class="strong" title="${Utils.esc(item.title)}">${Utils.esc(item.title)}</td>
        <td><span class="tag tag-blue">共享</span></td>
        <td class="small muted">${Utils.esc(item.grade||'—')}</td>
        <td class="small muted">${Utils.esc(item.subject||item.category||'—')}</td>
        <td class="small muted">${Utils.esc(item.region||'—')}</td>
        <td class="small">${Utils.esc(scope[item.kind]||'讲义')}</td>
        <td style="text-align:right"><a class="btn btn-sm" href="${Utils.esc(href)}">打开</a></td>
      </tr>`;
    }).join('');
  }

  function rowsHtml(list){
    if(!list.length){
      const filtered=hasFilter();
      /* 「线上」单独看时，把未登录 / 读取中 / 读取失败说清楚，别统一说成「还没有讲义」 */
      if(source==='online'&&!filtered){
        if(liveState==='nologin')
          return emptyBlock('登录后查看线上讲义库','线上讲义库和 siyuejn 工作台共用账号，登录后这里列出已上传的讲义（只读）。','<button class="btn btn-primary btn-sm" data-act="login">登录</button>');
        if(liveState==='loading')
          return emptyBlock('正在读取线上讲义库…','已上传的讲义按页取，稍等一下。','');
        if(liveState==='error')
          return emptyBlock('线上讲义库读取失败',Utils.esc(liveErr||'—'),'<button class="btn btn-sm" data-act="retry">重试</button>');
        if(liveState==='na')
          return emptyBlock('当前环境未接入线上接口','直接双击打开 html 没有后端，换成线上地址再试。','');
      }
      if(filtered)
        return emptyBlock('没有符合条件的讲义','换个关键词，或清空年级/状态筛选再试。','<button class="btn btn-sm" data-act="clear">清空筛选</button>');
      return emptyBlock('还没有讲义','从教材版本自动组一份（约 1 分钟），或先看看 siyuejn 线上讲义库里已上传的稿子。',
        '<button class="btn btn-primary btn-sm" data-act="new">自动组一份</button><button class="btn btn-sm" data-act="online">查看线上讲义库</button>');
    }
    return list.map(function(r){
      if(r.kind==='online'){
        return `<tr class="row-link" data-open-live="${Utils.esc(r.openUrl)}" tabindex="0">
          <td class="strong" title="${Utils.esc(r.title)}">${Utils.esc(r.title)}</td>
          <td>${srcTag('online')}</td>
          <td class="small muted">${Utils.esc(r.staff||'—')}</td>
          <td class="small muted">${r.cnt}</td>
          <td class="small muted">${Utils.esc(r.tpl)}</td>
          <td class="small">${r.status?Utils.statusLabel(r.status):'—'}</td>
          <td class="small muted" style="white-space:nowrap">${r.time}</td>
          <td style="text-align:right"><button class="btn btn-sm" data-open-live-btn="${Utils.esc(r.openUrl)}">打开</button></td>
        </tr>`;
      }
      return `<tr class="row-link" data-open="${r.id}" tabindex="0">
        <td class="strong">${Utils.esc(r.title)}</td>
        <td>${srcTag('local')}</td>
        <td class="small muted">${Utils.esc(r.grade)}</td>
        <td class="small muted">${r.cnt}</td>
        <td class="small muted">${Utils.esc(r.tpl)}</td>
        <td>${Utils.statusTag(r.status)}</td>
        <td class="small muted" style="white-space:nowrap">${r.time}</td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn btn-sm" data-dist="${r.id}">分发</button>
          <button class="btn btn-sm" data-dup="${r.id}" style="margin-left:6px">复制</button>
          <button class="btn btn-sm btn-danger" data-del="${r.id}" style="margin-left:6px">删除</button>
        </td>
      </tr>`;
    }).join('');
  }

  function infoHtml(m){
    const bits=[];
    bits.push(`本机 ${m.localAll} 份`);
    if(liveState==='ready') bits.push(`线上 ${livePg.total||liveItems.length} 份`);
    else if(liveState==='loading') bits.push('线上读取中…');
    else if(liveState==='nologin') bits.push('线上需登录');
    else if(liveState==='error') bits.push('线上读取失败');
    let s=bits.join(' · ');
    if(source==='all'&&liveState==='ready'&&liveItems.length&&livePage<(Number(livePg.totalPages)||1)){
      s+=` · 线上还有 ${Number(livePg.totalPages)-livePage} 页，切到「线上」翻页`;
    }
    if(grade||status) s+=' · 年级/状态筛选只作用于本机讲义';
    return s;
  }

  function shell(){
    const grades=[...new Set(Seed.textbooks.map(t=>t.grade))];
    return `
      <div class="page-head">
        <div class="page-title-wrap">
          <div class="page-title">讲义库</div>
        </div>
      </div>

      <div class="grid g4" id="hStats">
        <div class="stat"><div class="stat-top"><span class="stat-label">当前列表</span></div><div class="stat-val" id="stAll">0</div><div class="stat-foot" id="stAllFoot">份讲义</div></div>
        <div class="stat"><div class="stat-top"><span class="stat-label">${Utils.statusLabel('draft')}</span></div><div class="stat-val" id="stDraft">0</div><div class="stat-foot">需逐题校对</div></div>
        <div class="stat"><div class="stat-top"><span class="stat-label">${Utils.statusLabel('review')}</span></div><div class="stat-val" id="stReview">0</div><div class="stat-foot">讲次未定稿</div></div>
        <div class="stat"><div class="stat-top"><span class="stat-label">已发布</span></div><div class="stat-val" id="stPub">0</div><div class="stat-foot">可对外分发</div></div>
      </div>

      <div class="card mt20">
        <div class="card-head">
          <div class="row wrap" style="gap:8px;min-width:0">
            <div class="row wrap" style="gap:6px" role="group" aria-label="讲义来源">
              ${Object.keys(SRC_NAME).map(k=>`<button class="chip ${k===source?'on':''}" data-src="${k}" type="button" aria-pressed="${k===source?'true':'false'}">${SRC_NAME[k]}</button>`).join('')}
            </div>
            <input class="input" id="hKw" type="search" maxlength="120" placeholder="搜索标题 / 年级 / 老师…" value="${Utils.esc(kw)}" aria-label="搜索讲义" style="width:220px;height:32px">
            <button class="btn btn-sm" type="button" id="hSharedSearch" hidden>搜索</button>
            <select class="select" id="hGrade" style="width:auto;height:32px" aria-label="按年级筛选">
              <option value="">全部年级</option>
              ${grades.map(g=>`<option ${g===grade?'selected':''}>${g}</option>`).join('')}
            </select>
            <select class="select" id="hStatus" style="width:auto;height:32px" aria-label="按状态筛选">
              <option value="">全部状态</option>
              ${Object.keys(Seed.statusLabels).map(s=>`<option value="${s}" ${s===status?'selected':''}>${Utils.statusLabel(s)}</option>`).join('')}
            </select>
          </div>
          <button class="btn btn-sm" id="newBtn" type="button">新建讲义</button>
        </div>
        <div class="table-x">
        <table class="table" style="min-width:940px">
          <thead><tr id="hMineHead">
            <th>讲义标题</th><th style="width:78px">来源</th><th style="width:74px">年级</th>
            <th style="width:100px">讲次 / 题目</th><th style="width:170px">模板</th>
            <th style="width:104px">状态</th><th style="width:132px">更新时间</th><th style="width:190px"></th>
          </tr><tr id="hSharedHead" hidden>
            <th>讲义标题</th><th style="width:78px">来源</th><th>年级</th><th>科目</th><th>地区</th><th>类型</th><th></th>
          </tr></thead>
          <tbody id="hBody"></tbody>
        </table>
        </div>
        <div class="row mt12" style="justify-content:space-between;align-items:center;gap:10px">
          <span class="small muted" id="hInfo"></span>
          <div class="row" id="hPager" style="gap:8px;display:none">
            <button class="btn btn-sm" id="livePrev" type="button">上一页</button>
            <button class="btn btn-sm" id="liveNext" type="button">下一页</button>
          </div>
        </div>
      </div>
    `;
  }

  function refreshRows(){
    if(!rootEl) return;
    const isShared=source==='shared';
    for(const id of ['hStats','hGrade','hStatus','hMineHead']) rootEl.querySelector('#'+id).hidden=isShared;
    for(const id of ['hSharedHead','hSharedSearch']) rootEl.querySelector('#'+id).hidden=!isShared;
    rootEl.querySelector('#hKw').placeholder=isShared?'搜索标题 / 年级 / 科目 / 地区…':'搜索标题 / 年级 / 老师…';
    const m=merged();
    const body=rootEl.querySelector('#hBody');
    if(body) body.innerHTML=isShared?sharedRows():rowsHtml(m.list);
    const info=rootEl.querySelector('#hInfo');
    if(info) info.textContent=isShared?(shared.state==='ready'?`共享讲义 ${shared.total} 份`:''):infoHtml(m);
    const sa=rootEl.querySelector('#stAll'); if(sa) sa.textContent=m.list.length;
    const saf=rootEl.querySelector('#stAllFoot'); if(saf) saf.textContent='份讲义 · 本机 '+m.localAll+(liveState==='ready'?(' / 线上 '+(livePg.total||liveItems.length)):'');
    const cnt=function(s){ return m.list.filter(r=>r.status===s).length; };
    const sd=rootEl.querySelector('#stDraft'); if(sd) sd.textContent=cnt('draft');
    const sr=rootEl.querySelector('#stReview'); if(sr) sr.textContent=cnt('review');
    const sp=rootEl.querySelector('#stPub'); if(sp) sp.textContent=cnt('published');

    rootEl.querySelectorAll('[data-src]').forEach(function(b){
      const on=b.dataset.src===source;
      b.classList.toggle('on',on);
      b.setAttribute('aria-pressed',on?'true':'false');
    });
    const pager=rootEl.querySelector('#hPager');
    if(pager){
      const page=isShared?shared.page:Number(livePg.page||1);
      const totalPages=isShared?Math.ceil(shared.total/shared.pageSize):Number(livePg.totalPages)||1;
      const show=isShared?shared.state==='ready'&&totalPages>1:source==='online'&&liveState==='ready';
      pager.style.display=show?'':'none';
      const prev=rootEl.querySelector('#livePrev'), next=rootEl.querySelector('#liveNext');
      if(prev) prev.disabled=page<=1;
      if(next) next.disabled=page>=totalPages;
    }
  }

  function loadLive(page){
    if(source==='local'||source==='shared') return;
    if(!window.Real){ liveState='na'; refreshRows(); return; }
    if(!Real.ready()){ liveState='nologin'; refreshRows(); return; }
    liveState='loading'; liveErr=''; refreshRows();
    const filters=new URLSearchParams({page:page||livePage,pageSize:20,q:liveKeyword});
    const own=()=>Real.call('/my-handouts?'+filters);
    const catalog=Real.user()?.role==='teacher'?own():Real.call('/handout-library?'+filters).catch(error=>{
      if(error.status===403) return own();
      throw error;
    });
    catalog.then(function(res){
      liveItems=res.items||[];
      livePg=res.pagination||{};
      livePage=Number(livePg.page||page||1);
      liveState='ready';
      refreshRows();
    }).catch(function(e){
      liveState='error';
      liveErr=(e&&e.message)||'—';
      refreshRows();
    });
  }

  async function loadShared(page,query=kw.trim()){
    const request=++sharedRequest;
    shared={...shared,page,query,state:window.Real&&Real.ready()?'loading':'nologin'};
    refreshRows();
    if(shared.state==='nologin') return;
    try{
      const data=await Real.call('/module-library/books?'+new URLSearchParams({collection:'all',page,q:query}));
      if(request!==sharedRequest) return;
      shared={state:'ready',items:data.items||[],page:data.page||page,total:data.total||0,pageSize:data.pageSize||20,query,error:''};
    }catch(error){
      if(request!==sharedRequest) return;
      shared={...shared,state:error.status===401?'nologin':'error',error:error.message};
    }
    refreshRows();
  }

  function openLive(url){
    if(!url) return;
    window.open(url,'_blank','noopener');
  }

  function bind(root){
    /* 委托绑在每次 render 都重建的 .card 上，避免反复 render 叠加监听 */
    const card=root.querySelector('.card');
    root.querySelector('#hKw').addEventListener('input',function(e){ kw=e.target.value; if(source!=='shared')refreshRows(); });
    root.querySelector('#hKw').addEventListener('keydown',function(e){
      if(e.key!=='Enter') return;
      e.preventDefault();
      if(source==='shared'){ loadShared(1); return; }
      if(source==='local') return;
      liveKeyword=kw.trim(); livePage=1; loadLive(1);
    });
    root.querySelector('#hGrade').addEventListener('change',function(e){ grade=e.target.value; refreshRows(); });
    root.querySelector('#hStatus').addEventListener('change',function(e){ status=e.target.value; refreshRows(); });
    root.querySelector('#newBtn').onclick=function(){ App.navigate('builder'); };
    root.querySelector('#hSharedSearch').onclick=function(){ loadShared(1); };

    Utils.on(card,'click','[data-src]',function(e,node){
      e.preventDefault();
      const s=node.dataset.src;
      if(s===source) return;
      source=s;
      const url=new URL(location.href);
      if(source==='shared') url.searchParams.set('source','shared');
      else url.searchParams.delete('source');
      history.replaceState(history.state,'',url);
      if(source==='shared'){ loadShared(1); return; }
      refreshRows();
      if(source!=='local'&&(liveState==='idle'||liveState==='na'||liveState==='nologin'||liveState==='error')) loadLive(livePage);
    });

    /* 整行点开；行内按钮不触发跳转 */
    root.querySelector('#hBody').addEventListener('click',function(e){
      const empty=e.target.closest('[data-act]');
      if(empty){
        const a=empty.dataset.act;
        if(a==='new') App.navigate('builder');
        else if(a==='login'){ if(App.account) App.account(); }
        else if(a==='retry'){ if(source==='shared') loadShared(shared.page); else loadLive(livePage); }
        else if(a==='online'){
          if(liveState==='nologin'&&App.account){ App.account(); return; }
          source='online'; refreshRows(); loadLive(livePage);
        }
        else if(a==='clear'){ kw=''; grade=''; status=''; render(rootEl); return; }
        return;
      }
      const btn=e.target.closest('button');
      if(btn){
        if(btn.dataset.dist) App.navigate('security',{handoutId:btn.dataset.dist});
        else if(btn.dataset.dup) dup(btn.dataset.dup,root);
        else if(btn.dataset.del) remove(btn.dataset.del,root);
        else if(btn.dataset.openLiveBtn) openLive(btn.dataset.openLiveBtn);
        return;
      }
      const live=e.target.closest('tr[data-open-live]');
      if(live){ openLive(live.dataset.openLive); return; }
      const tr=e.target.closest('tr[data-open]');
      if(tr) App.navigate('editor',{handoutId:tr.dataset.open});
    });
    /* 行是 tabindex="0"，回车等同点击 */
    root.querySelector('#hBody').addEventListener('keydown',function(e){
      if(e.key!=='Enter'&&e.key!==' ') return;
      if(e.target.closest('button')) return;
      const tr=e.target.closest('tr[data-open],tr[data-open-live]');
      if(!tr) return;
      e.preventDefault();
      if(tr.dataset.openLive) openLive(tr.dataset.openLive);
      else App.navigate('editor',{handoutId:tr.dataset.open});
    });

    Utils.on(card,'click','#livePrev',function(){ if(source==='shared')loadShared(shared.page-1,shared.query); else if(livePage>1)loadLive(livePage-1); });
    Utils.on(card,'click','#liveNext',function(){ if(source==='shared')loadShared(shared.page+1,shared.query); else loadLive(livePage+1); });
  }

  function render(root){
    rootEl=root;
    root.innerHTML=shell();
    bind(root);
    refreshRows();
    if(source==='shared') loadShared(shared.page);
    else if(source!=='local') loadLive(livePage);
  }

  function dup(id,root){
    const src=Store.handout(id);
    if(!src) return;
    const h=JSON.parse(JSON.stringify(src));
    h.id=null;
    h.title=src.title+'（副本）';
    h.status='draft';
    Store.addHandout(h);
    Utils.toast('已复制为新讲义','ok');
    render(root);
  }

  function remove(id,root){
    const h=Store.handout(id);
    if(!h) return;
    Utils.modal(`<div class="modal-h">删除讲义？</div>
      <div class="small muted">「${Utils.esc(h.title)}」将从本机讲义列表移除，题库中的题目不受影响。</div>
      <div class="row mt20" style="justify-content:flex-end"><button class="btn" id="cDel">取消</button>
        <button class="btn btn-danger" id="doDel">删除</button></div>`);
    Utils.qs('#cDel').onclick=Utils.closeModal;
    Utils.qs('#doDel').onclick=function(){
      Store.deleteHandout(id);
      Utils.closeModal(); Utils.toast('已删除','ok'); render(root);
    };
  }

  Modules.handouts={render};
})();
