/* ============ 顶栏万能搜索 ============
   一次搜四类东西：页面/操作、讲义、题目、知识点。
   全部走本地数据（Store / Seed / KG），不发请求，输入即出结果。
   键盘：⌘K / Ctrl+K 聚焦，↑↓ 选择，Enter 打开，Esc 关闭。
*/
window.Search = (function(){
  let input=null, pop=null, items=[], active=-1, bound=false;

  /* 页面/操作：路由名 + 额外别名，别名让"打标""水印""上传"这些词能直接命中 */
  const EXTRA={
    handouts:['讲义库','首页','讲义列表','我的讲义','找讲义'],
    builder:['组讲义','自动生成','教材版本','讲次','新建讲义'],
    editor:['编辑讲义','改讲义','换题','推荐题目','分发PDF'],
    templates:['模板','教研室模板','版式','封面','页眉页脚'],
    upload:['上传','导入','Excel','Word','批量','入库'],
    library:['题库','题目','公共库','个人空间','图谱','知识点','知识图谱'],
    tagger:['打标','九章','AI','标签','知识点标注'],
    security:['水印','分发','溯源','隐写','指纹','安全']
  };

  function norm(s){ return String(s||'').toLowerCase(); }

  function collect(kw){
    const k=norm(kw);
    const out=[];
    const push=function(group,label,desc,act,mark){ out.push({group,label,desc,act,mark:mark||''}); };

    /* 1. 页面与操作 */
    Object.keys(App.ROUTES).forEach(function(r){
      const m=App.ROUTES[r];
      const hay=[r,m.name,m.group].concat(EXTRA[r]||[]).join(' ').toLowerCase();
      if(hay.indexOf(k)>=0) push('页面与操作', m.name, m.group, function(){ App.navigate(r); }, '');
    });

    /* 2. 讲义 */
    Store.handouts().forEach(function(h){
      const hay=norm(h.title+' '+h.grade+' '+(Utils.statusLabel(h.status)||''));
      if(hay.indexOf(k)>=0){
        const qn=(window.Store && Store.handoutCount) ? Store.handoutCount(h)
          : h.lectures.reduce((a,l)=>a+l.blocks.reduce((b,bl)=>b+bl.qids.length,0),0);
        push('讲义', h.title, h.grade+' · '+h.lectures.length+' 讲 / '+qn+' 题 · '+Utils.statusLabel(h.status),
          function(){ App.navigate('editor',{handoutId:h.id}); });
      }
    });

    /* 3. 公共题库在题库页检索，离线预览和个人空间可直接搜索。 */
    (function(){
      let res=null;
      const online = location.pathname.startsWith('/miniapp/workbench-next/');
      if (online) {
        push('题目', '在教研室公共题库搜索「'+kw+'」', '题干、知识点或题号',
          function(){ App.navigate('library',{kw:kw}); });
      } else {
        try{ res=QBank.query({kw:kw,size:4,page:1}); }catch(e){ res=null; }
      }
      if(res&&res.list.length){
        res.list.forEach(function(q){
          push('题目', q.stem.split('\n')[0].slice(0,46)+(q.stem.length>46?'…':''),
            (q.src==='real'
              ? (q.grade||'')+' · '+q.cup+' · 真题 '+q.id
              : (q.grade||'')+' · '+Utils.diffText(q.difficulty)+' · '+q.id)
              +'（共 '+res.total.toLocaleString()+' 道相关）',
            function(){ App.navigate('library',{kw:q.id}); });
        });
      }
      /* 本地（个人空间 + 手写精选）的题也搜一下，保证新上传的题能被搜到 */
      Store.questions(online ? {owner:'personal'} : undefined).forEach(function(q){
        const hay=norm(q.stem+' '+q.id+' '+(q.knowledgePoints||[]).join(' ')+' '+(q.grade||''));
        if(hay.indexOf(k)>=0){
          push('题目', q.stem.slice(0,46)+(q.stem.length>46?'…':''),
            (q.grade||'')+' · '+Utils.diffText(q.difficulty)+' · '+q.id,
            function(){ App.navigate('library',{kw:q.id, owner:q.owner}); });
        }
      });
    })();

    /* 4. 知识点（图谱数据是静态的，域与题量在这里现算） */
    const kg=window.KG;
    if(kg&&kg.nodes){
      const chm={}, dom={};
      (kg.domains||[]).forEach(function(d){ dom[d.id]=d.name; });
      (kg.chapters||[]).forEach(function(c){ chm[c.id]=dom[c.domain]||''; });
      kg.nodes.forEach(function(n){
        const hay=norm(n.name+' '+(n.chapterName||''));
        if(hay.indexOf(k)<0) return;
        const qn=QBank.countModule(n.id);
        push('知识点', n.name, (chm[n.ch]||'')+' · 该模块 '+qn.toLocaleString()+' 道题',
          function(){ App.navigate('library',{kg:n.id}); });
      });
    }
    return out;
  }

  /* ------------- 渲染 ------------- */
  function render(kw){
    kw=(kw||'').trim();
    if(!kw){ pop.hidden=true; items=[]; active=-1; return; }
    const all=collect(kw);
    /* 每组最多 5 条，总数控制在 16，避免下拉过长 */
    const groups={}, order=[];
    all.forEach(function(x){
      if(!groups[x.group]){ groups[x.group]=[]; order.push(x.group); }
      if(groups[x.group].length<5) groups[x.group].push(x);
    });
    items=[];
    order.forEach(function(g){ groups[g].forEach(function(x){ items.push(x); }); });
    items=items.slice(0,16);

    if(!items.length){
      pop.innerHTML='<div class="kbar-empty">没有匹配「'+Utils.esc(kw)+'」的内容</div>';
      pop.hidden=false; active=-1; return;
    }
    let html='', lastGroup='';
    items.forEach(function(x,i){
      if(x.group!==lastGroup){
        html+='<div class="kbar-gt">'+x.group+'</div>';
        lastGroup=x.group;
      }
      html+='<div class="kbar-item" data-i="'+i+'"><span class="t">'+Utils.esc(x.label)+'</span>'+
            '<span class="k">'+Utils.esc(x.desc)+'</span></div>';
    });
    html+='<div class="kbar-foot"><span>↑↓ 选择</span><span>Enter 打开</span><span>Esc 关闭</span></div>';
    pop.innerHTML=html;
    pop.hidden=false;
    active=0; paint();
  }
  function paint(){
    Utils.qsa('.kbar-item',pop).forEach(function(el,i){ el.classList.toggle('on',i===active); });
    const on=pop.querySelector('.kbar-item.on');
    if(on&&on.scrollIntoView) on.scrollIntoView({block:'nearest'});
  }
  function open(i){
    const x=items[i];
    if(!x) return;
    close();
    input.value='';
    x.act();
  }
  function close(){ pop.hidden=true; active=-1; items=[]; }

  function init(){
    input=document.getElementById('kbarInput');
    pop=document.getElementById('kbarPop');
    if(!input||!pop) return;
    if(input.dataset.bound) return;
    input.dataset.bound='1';

    input.addEventListener('input',function(){ render(input.value); });
    input.addEventListener('focus',function(){ if(input.value.trim()) render(input.value); });
    input.addEventListener('keydown',function(e){
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        if(!items.length) return;
        e.preventDefault();
        active=(active+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
        paint();
      }else if(e.key==='Enter'){
        if(items.length){ e.preventDefault(); open(active<0?0:active); }
      }else if(e.key==='Escape'){
        e.preventDefault(); close(); input.blur();
      }
    });
    pop.addEventListener('mousedown',function(e){
      const it=e.target.closest('.kbar-item');
      if(it){ e.preventDefault(); open(+it.dataset.i); }
    });
    document.addEventListener('click',function(e){
      if(!document.getElementById('kbar').contains(e.target)) close();
    });
    /* ⌘K / Ctrl+K：任意页面直接聚焦 */
    document.addEventListener('keydown',function(e){
      if((e.metaKey||e.ctrlKey)&&(e.key==='k'||e.key==='K')){
        e.preventDefault(); input.focus(); input.select();
        if(input.value.trim()) render(input.value);
      }
    });
    /* 快捷键提示按平台显示 */
    const kbd=document.getElementById('kbarKbd');
    if(kbd&&!/Mac|iPhone|iPad/.test(navigator.platform||'')) kbd.textContent='Ctrl K';
  }

  return {init,render};
})();
