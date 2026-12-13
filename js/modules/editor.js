/* ============ 讲义编辑（PDF式显示 + 精简推荐区） ============ */
(function(){
  let currentId=null;
  let selectedQid=null;
  let recoSrc='split';        // 推荐区题源：split（讲义真题，默认）/ gen（生成题）
  /* 手机/平板窄屏：和 css/app.css 里 @media(max-width:820px) 同一条线。
     桌面上所有移动端分支都不走，视觉与旧版完全一致。 */
  const isNarrow = function(){ return window.matchMedia('(max-width:820px)').matches; };
  /* 每题作答间距：默认值 = 题目内容高度的 2 倍（渲染后量出来）；老师可左右拖动改，
     改过的值按「讲义 + 题号」存 localStorage，重渲染保留。 */
  const GapStore={
    key:hid=>'tr_qgap_'+hid,
    all:function(hid){ const h=Store.draft?.(hid); if(h) return h.answerGaps||{}; try{ return JSON.parse(localStorage.getItem(this.key(hid))||'{}'); }catch(e){ return {}; } },
    get:function(hid,qid){ return this.all(hid)[qid]||null; },
    set:function(hid,qid,px){ const a={...this.all(hid),[qid]:Math.round(px)}; const h=Store.draft?.(hid); if(h){ h.answerGaps=a; Store.saveHandout(h); } else localStorage.setItem(this.key(hid),JSON.stringify(a)); }
  };
  /* 图片题的「题后留白」：图片高度固定，调 min-height 没反应（旧版拖动没效果的根因）。
     单独存一份，最终落成 .qblock 的 --q-pad，加在题间距后面。 */
  const QPadStore={
    key:hid=>'tr_qpad_'+hid,
    all:function(hid){ const h=Store.draft?.(hid); if(h) return h.figurePads||{}; try{ return JSON.parse(localStorage.getItem(this.key(hid))||'{}'); }catch(e){ return {}; } },
    get:function(hid,qid){ return this.all(hid)[qid]||null; },
    set:function(hid,qid,px){ const a={...this.all(hid),[qid]:Math.round(px)}; const h=Store.draft?.(hid); if(h){ h.figurePads=a; Store.saveHandout(h); } else localStorage.setItem(this.key(hid),JSON.stringify(a)); }
  };
  /* 全局作答间距倍数（题干高度的倍数，默认 2）。存进导出设置，和预览共用同一份。
     单独拖过手柄的题保留自己的 px 覆盖，不受倍数影响。 */
  function gapRatio(){ const s=(window.HandoutExport&&HandoutExport.settings(currentId))||{}; return s.ansGapRatio||2; }
  function applyGapRatio(scope, ratio){
    scope.querySelectorAll('.qblock').forEach(function(el){
      const qid=el.dataset.q;
      const head=el.querySelector('.qblock-head');
      const fig=el.querySelector('.qfig');
      const contentH=Math.max(head?head.offsetHeight:0, fig?fig.offsetHeight:0);
      if(fig){
        /* 图片题：图高就是内容高，倍数放大没有意义（会等于再空一整张图的高度）。
           默认不加额外留白，只有老师单独拖过这一题才用存下来的 px。 */
        const pad=qid?QPadStore.get(currentId,qid):null;
        el.style.setProperty('--q-pad', Math.max(0, Math.round(pad||0))+'px');
        return;
      }
      if(qid && GapStore.get(currentId, qid)) return;   /* 单独拖过，保留 */
      el.style.setProperty('--ans-h', Math.max(56, Math.round(contentH*ratio))+'px');
    });
  }
  /* 版式变量：题与题之间、题干与图之间、图宽。页面调完导出立刻也是同一个值。
     注意 0 是合法值（老师会想「题与题贴紧」「图与题干贴紧」），
     所以不能写 Number(x)||默认值——那样滑块拖到 0 会被弹回默认，等于调不动。 */
  function numOr(v, d){
    const n = Number(v);
    return (v===null || v===undefined || v==='' || !isFinite(n)) ? d : n;
  }
  function applyLayoutVars(scope){
    const s=(window.HandoutExport&&HandoutExport.settings(currentId))||{};
    if(!scope) return;
    scope.style.setProperty('--q-gap', Math.max(0, Math.round(numOr(s.questionGap,18)))+'px');
    scope.style.setProperty('--fig-gap', Math.max(0, Math.round(numOr(s.figGap,6)))+'px');
    scope.style.setProperty('--fig-w-n', (Math.max(50,Math.min(100,numOr(s.figW,100)))/100)+'');
  }

  /* ============ 左侧大纲 ============
     组完讲义最常做的两件事：把讲次换个顺序、把某一块的题删掉几道。
     不放在「版式设置」弹窗里，做成常驻左栏：
       · 讲次行可拖拽换位（拖到某行的上半 = 插到它前面，下半 = 插到后面）；
       · 每块右边 −/+ 调本讲义排几道，存 block.show，题池一条不动；
       · 点讲次滚到那一讲、点块滚到那一块。
     拖拽在触屏上不灵，所以每讲还带 ↑↓ 按钮当兜底。 */
  const OL_KEY='tr_ol_open';
  function olOpen(){
    const v=localStorage.getItem(OL_KEY);
    if(v==='1') return true;
    if(v==='0') return false;
    return window.innerWidth>=1280;      /* 没表过态：宽屏展开，小屏先收着 */
  }
  function setOlOpen(root,open){
    localStorage.setItem(OL_KEY,open?'1':'0');
    const lay=root.querySelector('#edLayout');
    if(lay) lay.classList.toggle('ol-on',open);
    const b=root.querySelector('#olBtn');
    if(b) b.setAttribute('aria-pressed',open?'true':'false');
  }
  const olShort=function(t){
    return String(t||'').replace(/^第\s*\d+\s*讲\s*[·:：-]?\s*/,'')||'未命名';
  };
  function olModName(B){
    if(B.sec) return B.sec;
    const m=Seed.modules.find(function(x){ return x.id===B.module; });
    return (m?m.name:B.module)||'未命名模块';
  }
  function outlineHtml(h){
    const lecQ=function(L){ return L.blocks.reduce(function(a,B){ return a+Store.blockCount(B); },0); };
    const total=h.lectures.reduce(function(a,L){ return a+lecQ(L); },0);
    return `
      <aside class="ol" id="olPanel" aria-label="讲义大纲">
        <div class="ol-head">
          <span class="ol-title">大纲</span>
          <span class="ol-stat">${h.lectures.length} 讲 · ${total} 题</span>
          <button class="ol-x" id="olClose" type="button" aria-label="收起大纲" title="收起大纲（顶栏还能再打开）">${Icons.icon('menu')}</button>
        </div>
        <div class="ol-body" id="olBody">
          ${h.lectures.map(function(L,li){
            const nq=lecQ(L);
            return `<div class="ol-lec" draggable="true" data-lec="${Utils.esc(L.id)}" data-li="${li}" title="按住可拖动换讲次顺序">
              <span class="ol-grip" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="ol-no">${li+1}</span>
              <span class="ol-nm" title="${Utils.esc(olShort(L.title))}">${Utils.esc(olShort(L.title))}</span>
              <span class="ol-qn" title="本讲 ${nq} 题">${nq}</span>
              <span class="ol-mv">
                <button type="button" data-move="-1" ${li===0?'disabled':''} aria-label="上移这一讲" title="上移">▲</button>
                <button type="button" data-move="1" ${li===h.lectures.length-1?'disabled':''} aria-label="下移这一讲" title="下移">▼</button>
                <button type="button" data-del="1" class="ol-del" aria-label="删除这一讲" title="删除这一讲">✕</button>
              </span>
            </div>`+
            (L.blocks.length?'':'<div class="ol-addblk" data-addblk="1" data-lec="'+L.id+'" title="这一讲还没有模块，先加一块才有题可调">＋ 添加模块</div>')+
            L.blocks.map(function(B,bi){
              const n=Store.blockCount(B), all=(B.qids||[]).length;
              return `<div class="ol-blk${n?'':' is-off'}" data-lec="${Utils.esc(L.id)}" data-bi="${bi}" title="${Utils.esc(olModName(B))} · 本讲义排 ${n} 道（点 + 可以从题库继续加，题量不设上限）">
                <span class="ol-bn">${Utils.esc(olModName(B))}</span>
                <span class="ol-step">
                  <button type="button" data-step="-1" ${n<=0?'disabled':''} aria-label="少排一道">−</button>
                  <b>${n}</b>
                  <button type="button" data-step="1" aria-label="多排一道">+</button>
                </span>
              </div>`;
            }).join('');
          }).join('')}
        </div>
        <div class="ol-foot">
          <button class="ol-add" id="olAddLec" type="button" title="在末尾新增一讲（模块结构照最后一讲）">＋ 新增一讲</button>
          <span class="ol-hint">拖动改讲次 · −/+ 改每块题量</span>
        </div>
      </aside>`;
  }

  const moreQuestions = Store.moreQuestions;

  function scrollToEl(root, el){
    if(!el) return;
    const top=el.getBoundingClientRect().top+window.scrollY-84;
    window.scrollTo({top:Math.max(0,top),behavior:'smooth'});
  }

  /* ============ 大纲里加/删讲次 ============
     原来加一讲只能回组讲义页重新生成，改一讲顺序、补一讲都要重来。
     这里在大纲尾部（或某一讲后面）直接加：
       · 模块结构抄旁边那一讲（模块构成、讲末练习题/巩固题都一样）；
       · 题从题库挑「本讲义没用过的」，块与块之间也不重复；
       · 编号接着模板排（例1 练1 练2 例2 …），不是从头乱来。
     新讲默认标题「第N讲（上一讲的名字）续」，点纸面标题就能改。 */
  function newLecTitle(tpl, idx){
    const base=tpl?olShort(tpl.title):'';
    return '第'+(idx+1)+'讲 ' + ((base && base!=='未命名') ? base+'（续）' : '新讲');
  }
  /* 标号按模板的形状续：例题后面跟几道练习，新讲就还是几道 */
  function makeLabels(tplLabels, n){
    const first=String((tplLabels&&tplLabels[0])||'');
    let lp=0;
    if(/^例/.test(first)){
      for(let i=1;i<tplLabels.length;i++){
        if(/^练/.test(tplLabels[i])) lp++;
        else break;
      }
      const out=[]; let ex=0, pr=0;
      while(out.length<n){
        out.push('例'+(++ex));
        if(out.length>=n) break;
        for(let j=0;j<lp && out.length<n;j++) out.push('练'+(++pr));
      }
      return out;
    }
    const sec=/^(习题|巩固)/.exec(first);
    if(sec){
      const out=[]; for(let i=0;i<n;i++) out.push(sec[1]+(i+1));
      return out;
    }
    return [];
  }
  /* 新加模块时按老师填的「例题数 / 每例题练习数」排号：例1 练1 练2 例2 … */
  function exLabels(n, lp){
    const out=[]; let ex=0, pr=0;
    while(out.length<n){
      out.push('例'+(++ex));
      if(out.length>=n) break;
      for(let j=0;j<lp && out.length<n;j++) out.push('练'+(++pr));
    }
    return out;
  }
  /* 从题库给一块挑 n 道没用过的题，返回 {qids,labels,qsrc,src,got,miss} */
  function fillBlock(h, L, B, n, extra){
    const nb={qids:[], labels:[], qsrc:{}, src:'gen', got:0, miss:0};
    if(n<=0) return nb;
    const picks=moreQuestions(h, L, B, n, extra);
    const sorted=picks.slice().sort(function(a,b){
      return Store.compareQuestionDifficulty(a,b);
    });
    let s=0,g=0;
    sorted.forEach(function(q){
      nb.qids.push(q.id);
      const k=(q.src==='split')?'split':'gen';
      nb.qsrc[q.id]=k;
      if(k==='split') s++; else g++;
    });
    nb.got=sorted.length;
    nb.miss=Math.max(0, n-sorted.length);
    nb.src=s&&g?'mix':(s?'split':'gen');
    const lb=makeLabels(B.labels, nb.qids.length);
    if(lb.length) nb.labels=lb;
    if(!nb.qids.length) delete nb.qsrc;
    return nb;
  }

  /* at = 插到第几讲之前（0 是开头，等于末讲数就是追加） */
  async function addLectureAt(root, at){
    const h=Store.handout(currentId); if(!h) return;
    const arr=h.lectures||[];
    const idx=Math.max(0,Math.min(arr.length, at));
    /* 模板：往上找最近一讲「真有模块」的（空讲抄不出结构）；
       插在最前面就抄整份讲义里第一个有块的讲 */
    let tpl=null;
    for(let i=idx-1;i>=0;i--){
      if(arr[i] && (arr[i].blocks||[]).length){ tpl=arr[i]; break; }
    }
    if(!tpl) tpl=arr.find(function(L){ return (L.blocks||[]).length; })||null;
    if(!tpl || !(tpl.blocks||[]).length){
      const r=Store.addLecture(currentId, idx, {title:newLecTitle(tpl, idx), blocks:[]});
      if(!r) return;
      rerender(root);
      scrollToLec(root, r.lecture.id);
      Utils.toast('已新增一讲：这一讲还没有模块，点大纲里的「＋ 添加模块」配内容');
      return;
    }
    const used=[]; let got=0, miss=0, blocks=0;
    const tplView={id:'_new', blocks:tpl.blocks};   /* 讲末块的模块池照模板算 */
    await Store.prepareModuleQuestions(tpl.blocks.map(block => block.module));
    if (!root.isConnected || currentId !== h.id) return;
    const nbs=tpl.blocks.map(function(B){
      const n=Store.blockCount(B);
      const nb=fillBlock(h, tplView, {module:B.module, sec:B.sec, labels:B.labels}, n, used);
      nb.qids.forEach(function(id){ used.push(id); });
      const out={module:B.module, qids:nb.qids, labels:nb.labels, qsrc:nb.qsrc, src:nb.src};
      if(B.sec) out.sec=B.sec;
      if(!nb.labels.length) delete out.labels;
      if(!nb.qids.length) delete out.qsrc;
      got+=nb.got; miss+=nb.miss; if(nb.got) blocks++;
      return out;
    });
    const r=Store.addLecture(currentId, idx, {title:newLecTitle(tpl, idx), blocks:nbs});
    if(!r) return;
    rerender(root);
    scrollToLec(root, r.lecture.id);
    const name=olShort(r.lecture.title);
    if(!got){
      Utils.toast('已新增「'+name+'」，但这个模块的题已经在别的讲里用过了，点块上的 + 从题库补','err');
    }else if(miss){
      Utils.toast('已新增「'+name+'」：照「'+olShort(tpl.title)+'」的结构排了 '+blocks+' 块 / '+got+' 题；还有 '+miss+' 道题库没补上','err');
    }else{
      Utils.toast('已新增「'+name+'」：'+blocks+' 块 / '+got+' 题（题目都是本讲义没用过的）','ok');
    }
  }
  /* 新讲的纸面分页是异步的（裁图落地后会重排），滚两次才稳 */
  function scrollToLec(root, lid){
    const goto=function(){
      const el=root.querySelector('.lecture[data-lec="'+lid+'"]');
      if(el) scrollToEl(root, el);
    };
    setTimeout(goto, 60); setTimeout(goto, 320);
  }

  function confirmRemoveLecture(root, li, L){
    const nq=(L.blocks||[]).reduce(function(a,B){ return a+Store.blockCount(B); },0);
    const box=Utils.modal(
      '<div class="modal-h">删除「'+Utils.esc(olShort(L.title))+'」这一讲？</div>'+
      '<div class="small">这一讲（'+nq+' 道题）会整讲从讲义里移除，后面的讲次自动前移并重编号。</div>'+
      '<div class="notice notice-warn small mt12">题目本身还在题库里；讲义里的删改回不来，要留底先导出 PDF。</div>'+
      '<div class="row mt20" style="justify-content:flex-end;gap:8px">'+
        '<button class="btn" id="dlCancel" type="button">取消</button>'+
        '<button class="btn btn-danger" id="dlOk" type="button">删除这一讲</button>'+
      '</div>');
    const c=box.querySelector('#dlCancel'); if(c) c.onclick=Utils.closeModal;
    const ok=box.querySelector('#dlOk');
    if(ok) ok.onclick=function(){
      if(!Store.removeLecture(currentId, li)) return;
      Utils.closeModal();
      rerender(root);
      Utils.toast('已删除「'+olShort(L.title)+'」');
    };
  }

  /* 空讲唯一的入口：选一个模块 + 例题/练习数，题从题库挑没用过的补进来 */
  function openAddBlock(root, lid){
    const h=Store.handout(currentId); if(!h) return;
    const L=(h.lectures||[]).find(function(x){ return x.id===lid; }); if(!L) return;
    const first=(h.lectures||[]).map(function(x){
      return (x.blocks||[]).find(function(b){ return b.module && String(b.module).charAt(0)!=='@'; });
    }).find(Boolean);
    const def=first?first.module:'';
    /* 215 个模块按章分组，一口气铺平了根本找不到 */
    const byCh={}, order=[];
    (Seed.modules||[]).forEach(function(m){
      if(!byCh[m.chapter]){ byCh[m.chapter]=[]; order.push(m.chapter); }
      byCh[m.chapter].push(m);
    });
    const opts=order.map(function(cid){
      const g=byCh[cid], m0=g[0];
      const lab=[m0.chapterName, m0.grade, m0.term].filter(Boolean).join(' · ');
      return '<optgroup label="'+Utils.esc(lab)+'">'+g.map(function(m){
        return '<option value="'+Utils.esc(m.id)+'"'+(m.id===def?' selected':'')+'>'+Utils.esc(m.name)+'</option>';
      }).join('')+'</optgroup>';
    }).join('');
    const box=Utils.modal(
      '<div class="modal-h">给「'+Utils.esc(olShort(L.title))+'」加一个模块</div>'+
      '<div class="small muted" style="margin-bottom:12px">这一讲还没有内容。选知识模块、定例题与练习数，题从题库里挑本讲义没用过的。</div>'+
      '<div class="field"><span class="label">知识模块</span><select class="select" id="abMod" style="width:100%">'+opts+'</select></div>'+
      '<div class="field-row">'+
        '<div class="field"><span class="label">例题数</span><input class="input" id="abEx" type="number" min="1" value="3"></div>'+
        '<div class="field"><span class="label">每道例题后跟练习</span><input class="input" id="abLp" type="number" min="0" value="1"></div>'+
      '</div>'+
      '<div class="small muted" id="abPrev"></div>'+
      '<div class="row mt20" style="justify-content:flex-end;gap:8px">'+
        '<button class="btn" id="abCancel" type="button">取消</button>'+
        '<button class="btn btn-primary" id="abOk" type="button">加进这一讲</button>'+
      '</div>');
    const $=function(id){ return box.querySelector('#'+id); };
    const exEl=$('abEx'), lpEl=$('abLp'), prev=$('abPrev');
    const calc=function(){
      const ex=Math.max(1, Math.round(Number(exEl.value))||1);
      const lp=Math.max(0, Math.round(Number(lpEl.value))||0);
      const n=ex+ex*lp;
      if(prev) prev.textContent='这一块会排 '+n+' 道（'+ex+' 例 + '+(ex*lp)+' 练），题目按难度从易到难';
      return n;
    };
    calc();
    [exEl,lpEl].forEach(function(el){ if(el) el.addEventListener('input',calc); });
    const c=$('abCancel'); if(c) c.onclick=Utils.closeModal;
    const ok=$('abOk');
    if(ok) ok.onclick=async function(){
      const mid=($('abMod')||{}).value;
      if(!mid) return;
      const ex=Math.max(1, Math.round(Number(exEl.value))||1);
      const lp=Math.max(0, Math.round(Number(lpEl.value))||0);
      const n=ex+ex*lp;
      ok.disabled = true;
      await Store.prepareModuleQuestions([mid]);
      if (!ok.isConnected || currentId !== h.id) return;
      const nb=fillBlock(h, L, {module:mid}, n, []);
      const block={module:mid, qids:nb.qids, qsrc:nb.qsrc, src:nb.src};
      if(nb.qids.length){
        /* 例题/练习的比例照老师刚才填的来，不是一律 例1 练1 交替 */
        block.labels=exLabels(nb.qids.length, lp);
      }
      if(!nb.qids.length) delete block.qsrc;
      if(!Store.addBlock(currentId, lid, null, block)) return;
      Utils.closeModal();
      rerender(root);
      if(nb.got<n) Utils.toast('模块已加进这一讲，但题库只补到 '+nb.got+'/'+n+' 道，点块上的 + 再补','err');
      else Utils.toast('已加模块：'+nb.got+' 道（按难度从易到难）','ok');
    };
  }
  /* 大纲里的所有交互：拖讲次、↑↓、−/+、点定位 */
  function bindOutline(root){
    const panel=root.querySelector('#olPanel'); if(!panel) return;
    const closeBtn=panel.querySelector('#olClose');
    if(closeBtn) closeBtn.onclick=function(){ setOlOpen(root,false); };
    /* 随时加一讲：追加在末尾，结构照最后一讲抄，之后拖到想要的位置 */
    const addBtn=panel.querySelector('#olAddLec');
    if(addBtn) addBtn.onclick=function(){
      const h=Store.handout(currentId); if(!h) return;
      addLectureAt(root, (h.lectures||[]).length);
    };
    /* 空讲的「＋ 添加模块」：有块才有 −/+ 可调 */
    Utils.qsa('.ol-addblk',panel).forEach(function(el){
      el.addEventListener('click',function(e){
        e.stopPropagation();
        openAddBlock(root, el.dataset.lec);
      });
    });
    let dragLi=null;
    const clearMarks=function(){
      Utils.qsa('.ol-lec',panel).forEach(function(x){ x.classList.remove('drop-before','drop-after'); });
    };
    Utils.qsa('.ol-lec',panel).forEach(function(row){
      const li=Number(row.dataset.li), lid=row.dataset.lec;
      row.addEventListener('dragstart',function(e){
        dragLi=li;
        row.classList.add('dragging');
        try{ e.dataTransfer.setData('text/plain',String(li)); e.dataTransfer.effectAllowed='move'; }catch(_){}
      });
      row.addEventListener('dragend',function(){ row.classList.remove('dragging'); clearMarks(); dragLi=null; });
      row.addEventListener('dragover',function(e){
        if(dragLi===null) return;
        e.preventDefault();
        const r=row.getBoundingClientRect();
        clearMarks();
        row.classList.add(e.clientY-r.top>r.height/2?'drop-after':'drop-before');
      });
      row.addEventListener('dragleave',function(){ row.classList.remove('drop-before','drop-after'); });
      row.addEventListener('drop',function(e){
        e.preventDefault(); clearMarks();
        if(dragLi===null) return;
        const r=row.getBoundingClientRect();
        const after=e.clientY-r.top>r.height/2;
        let to=li+(after?1:0);
        const from=dragLi; dragLi=null;
        if(to>from) to-=1;
        if(Store.moveLecture(currentId,from,to)){
          rerender(root);
          Utils.toast('已把「'+olShort(Store.handout(currentId).lectures[to].title)+'」挪到第 '+(to+1)+' 讲');
        }
      });
      row.addEventListener('click',function(e){
        const mv=e.target.closest&&e.target.closest('[data-move]');
        if(mv){
          e.stopPropagation();
          const from=li, to=from+Number(mv.dataset.move);
          if(Store.moveLecture(currentId,from,to)) rerender(root);
          return;
        }
        const del=e.target.closest&&e.target.closest('[data-del]');
        if(del){
          e.stopPropagation();
          const hh=Store.handout(currentId);
          const LL=hh&&(hh.lectures||[])[li];
          if(LL) confirmRemoveLecture(root, li, LL);
          return;
        }
        if(dragLi!==null) return;
        scrollToEl(root, root.querySelector('.lecture[data-lec="'+lid+'"]'));
        /* 笔记本上的大纲是浮层抽屉，点完就收起来，别一直压着纸面 */
        if(getComputedStyle(panel).position==='fixed') setOlOpen(root,false);
      });
    });
    Utils.qsa('.ol-blk',panel).forEach(function(row){
      const lid=row.dataset.lec, bi=Number(row.dataset.bi);
      row.addEventListener('click',async function(e){
        const btn=e.target.closest&&e.target.closest('[data-step]');
        const h=Store.handout(currentId);
        const L=h&&h.lectures.find(function(x){ return x.id===lid; });
        const B=L&&L.blocks[bi];
        if(!btn||!B) return;
        e.stopPropagation();
        const all=(B.qids||[]).length, cur=Store.blockCount(B);
        const next=cur+Number(btn.dataset.step);
        if(next<0) return;
        if(next>all){
          /* 题量没有上限：这一块的题池排满了，就从题库补一道进来，再排出去 */
          if (btn.disabled) return;
          btn.disabled = true;
          await Store.prepareModuleQuestions([B.module, ...L.blocks.map(block => block.module)]);
          btn.disabled = false;
          if (!btn.isConnected || currentId !== h.id) return;
          const pick=moreQuestions(h, L, B, 1);
          if(!pick.length){
            Utils.toast('题库里这个模块的题已经全在这份讲义里了，没有可补的','err');
            return;
          }
          if(!Store.appendQuestion(currentId,lid,bi,pick[0].id)) return;
        }
        if(next===0) Utils.toast(olModName(B)+' 这一块先不排题（题池还在，点 + 就能排回来）');
        if(Store.setBlockCount(currentId,lid,bi,next)) rerender(root);
      });
      row.addEventListener('mouseenter',function(){ row.classList.add('hot'); });
      row.addEventListener('mouseleave',function(){ row.classList.remove('hot'); });
    });
  }
  /* 只可能是「结构变了」：整块重画会丢滚动位置与大纲滚动，这里存下来还原 */
  function rerender(root){
    const y=window.scrollY;
    const ob=root.querySelector('#olBody'); const oy=ob?ob.scrollTop:0;
    renderBody(root);
    window.scrollTo(0,y);
    const ob2=root.querySelector('#olBody'); if(ob2) ob2.scrollTop=oy;
  }


  /* ============ 纸面分页 ============
     一讲原来就是一整张 .p-sheet，题目上了几十上百道就被拖成一条几百屏的白纸——
     版心、页脚页码全被拉变形，看着不像讲义。这里按纸张比例算出每页的可用高度，
     把一讲切成若干张真正的 A4：
       · 题块是不可分的原子，宁可页底留白，也不把一道题劈成两半；
       · 模块卡片跨页时，续页补一个「（续）」模块头，读者知道这还在同一模块；
       · 页眉逐页重复，页码交给 CSS counter 自己数，和导出 PDF 的页脚对得上。
     裁图是懒加载的：第一次量高度时它们还是 0，图落地后页数会变，
     所以记一份「分页前」的原始节点，图加载完再排一次。 */
  const LEC_ORIGIN = new Map();          // 讲次 id → 分页前的原始节点（用来重排）
  let repagCount = 0;

  function outerH(el){
    const cs=getComputedStyle(el);
    return el.offsetHeight+(parseFloat(cs.marginTop)||0)+(parseFloat(cs.marginBottom)||0);
  }

  function paginateOne(sheet, spec){
    const W=sheet.getBoundingClientRect().width||0;
    if(W<240) return null;                    /* 还没布局出来，别乱切 */
    const pageH=Math.round(W*spec.rh/spec.rw);
    const cs=getComputedStyle(sheet);
    const padT=parseFloat(cs.paddingTop)||0, padB=parseFloat(cs.paddingBottom)||0;
    const kids=Array.prototype.slice.call(sheet.children);
    const head=kids.filter(function(el){ return el.classList.contains('lec-runhead'); })[0]||null;
    const headH=head?outerH(head):0;
    /* 3px 余量：行高/边框四舍五入后偶尔会顶出一行，让纸边留一点白总比溢出去好 */
    const avail=pageH-padT-padB-headH-3;
    if(avail<120) return null;

    const atoms=[];
    /* 模块头文本先抄一份：分页时子元素会被一个个搬进新页，搬完原 frame 就空了，
       续页再 querySelector('.mod-h') 只能拿到 null */
    const modHeads=new Map();
    kids.forEach(function(el){
      if(el===head) return;
      if(el.classList.contains('mod-frame')){
        const mh=el.querySelector('.mod-h');
        modHeads.set(el, mh?mh.textContent.trim():'');
        Array.prototype.slice.call(el.children).forEach(function(ch){
          atoms.push({el:ch, frame:el, h:outerH(ch)});
        });
      } else atoms.push({el:el, frame:null, h:outerH(el)});
    });
    if(!atoms.length) return null;

    /* 模块卡片自己的「外框开销」：1px 边框 ×2 + 上下内边距 + 下外边距。
       页还没进文档时子元素量不到，只能按常量记账——但常量里漏了 margin-bottom（16px），
       一页挂两个模块卡就会多出 30 来像素，纸面被悄悄撑得比 A4 高。这里从现有卡片读一次。 */
    let frameBox=24;
    const f0=kids.filter(function(el){ return el.classList.contains('mod-frame'); })[0];
    if(f0){
      const fs=getComputedStyle(f0);
      const box=(parseFloat(fs.paddingTop)||0)+(parseFloat(fs.paddingBottom)||0)
        +(parseFloat(fs.borderTopWidth)||0)+(parseFloat(fs.borderBottomWidth)||0)
        +(parseFloat(fs.marginBottom)||0);
      if(box>0) frameBox=box;
    }

    const pages=[];
    let cur=null, used=0, frames=null;
    const started=new Set();                  /* 已经开过头的模块：续页要补「（续）」 */
    const openPage=function(){
      const pg=document.createElement('div');
      pg.className='p-sheet lec-page lecture';
      pg.dataset.lec=sheet.dataset.lec||'';
      if(sheet.dataset.paper) pg.setAttribute('data-paper', sheet.dataset.paper);
      if(!pages.length&&sheet.id) pg.id=sheet.id;
      if(head) pg.appendChild(head.cloneNode(true));
      cur=pg; used=headH; frames=new Map(); pages.push(pg);
    };
    openPage();
    atoms.forEach(function(a){
      if(used>headH+1 && used+a.h>avail) openPage();
      let host=cur;
      if(a.frame){
        if(!frames.has(a.frame)){
          const f=document.createElement('div');
          f.className=a.frame.className;
          if(a.frame.dataset.blk) f.dataset.blk=a.frame.dataset.blk;
          cur.appendChild(f);
          frames.set(a.frame, f);
          used+=frameBox;
          /* 这一页从模块中间开始：重画一行「（续）」，别让读者以为换模块了。
             页还没进文档，子元素量不到高度，所以续头按 CSS 里的固定 18+6 记账。 */
          if(started.has(a.frame)&&!a.el.classList.contains('mod-h')&&modHeads.get(a.frame)){
            const cont=document.createElement('div');
            cont.className='mod-h mod-h-cont';
            cont.textContent=modHeads.get(a.frame)+'（续）';
            f.appendChild(cont);
            used+=24;
          }
        }
        host=frames.get(a.frame);
        started.add(a.frame);
      }
      host.appendChild(a.el);
      used+=a.h;
    });
    return pages;
  }

  /* 把一讲切页；已经切过的（.lec-page）先还原成原始节点再切，可反复调用 */
  function paginateLectures(root){
    const paper=root.querySelector('.paper'); if(!paper) return;
    const csp=getComputedStyle(paper);
    const ratio=String(csp.getPropertyValue('--paper-ratio')||'210 / 297').split('/');
    const spec={rw:parseFloat(ratio[0])||210, rh:parseFloat(ratio[1])||297};
    const sheets=Array.prototype.slice.call(paper.querySelectorAll('.lecture:not(.lec-page)'));
    sheets.forEach(function(sheet){
      const lid=sheet.dataset.lec||'';
      if(!LEC_ORIGIN.has(lid)) LEC_ORIGIN.set(lid, sheet.cloneNode(true));
      const pages=paginateOne(sheet, spec);
      if(!pages||!pages.length) return;
      const frag=document.createDocumentFragment();
      pages.forEach(function(p){ frag.appendChild(p); });
      sheet.parentNode.replaceChild(frag, sheet);
    });
    watchSheetImages(root);
  }

  /* 图落地后高度会变：等这一批图都有了尺寸，再整讲重排一次 */
  function watchSheetImages(root){
    const paper=root.querySelector('.paper'); if(!paper) return;
    const imgs=Array.prototype.slice.call(paper.querySelectorAll('.qfig img')).filter(function(im){ return !im.complete; });
    if(!imgs.length||repagCount>=3) return;
    let left=imgs.length, done=false;
    const tick=function(){
      if(done) return;
      if(--left>0) return;
      done=true; repagCount++;
      repaginate(root);
    };
    imgs.forEach(function(im){
      im.addEventListener('load',tick,{once:true});
      im.addEventListener('error',tick,{once:true});
    });
    setTimeout(function(){ if(!done){ done=true; repagCount++; repaginate(root); } }, 1600);
  }

  /* 重排是从 LEC_ORIGIN 的克隆重新切的，而那份快照只记着「第一次分页时」的样子。
     老师后来拖出来的 --ans-h / --q-pad 是写在当前页的节点上的，快照里没有，
     于是 260ms 后重排一跑，间距就被旧值顶回去——看着像「被页面限制弹回来了」。
     所以重建前先按题号把真实的内联间距抄一份，贴到新节点上再量高度：
     这一道撑高了、本页放不下，它就会顺着流到下一页，而不是原地缩回去。 */
  function grabQStyles(pages){
    const m=new Map();
    pages.forEach(function(p){
      Array.prototype.forEach.call(p.querySelectorAll('.qblock'), function(el){
        const qid=el.dataset.q; if(!qid) return;
        const a=el.style.getPropertyValue('--ans-h'), g=el.style.getPropertyValue('--q-pad');
        if(a||g) m.set(qid,{a:a,g:g});
      });
    });
    return m;
  }
  function pasteQStyles(sheet, styles){
    if(!styles||!styles.size) return;
    Array.prototype.forEach.call(sheet.querySelectorAll('.qblock'), function(el){
      const s=styles.get(el.dataset.q); if(!s) return;
      if(s.a) el.style.setProperty('--ans-h', s.a);
      if(s.g) el.style.setProperty('--q-pad', s.g);
    });
  }

  function repaginate(root){
    const paper=root.querySelector('.paper'); if(!paper) return;
    const y=window.scrollY;
    const ids=Array.from(new Set(Array.prototype.map.call(paper.querySelectorAll('.lec-page'), function(p){ return p.dataset.lec; })));
    ids.forEach(function(id){
      const origin=LEC_ORIGIN.get(id); if(!origin) return;
      const pages=Array.prototype.slice.call(paper.querySelectorAll('.lec-page')).filter(function(p){ return p.dataset.lec===id; });
      if(!pages.length) return;
      const styles=grabQStyles(pages);          /* 先抄，页一删就没了 */
      const sheet=origin.cloneNode(true);
      pages[0].parentNode.insertBefore(sheet, pages[0]);
      pages.forEach(function(p){ p.remove(); });
      pasteQStyles(sheet, styles);
    });
    paginateLectures(root);
    window.scrollTo(0,y);
  }

  /* 间距、图宽这些一动，题块高度就变了，页边界得重算。
     滑块是连续拖的，所以攒 260ms 再算一次，别每一帧都重排。 */
  let repagTimer=null;
  function scheduleRepaginate(){
    clearTimeout(repagTimer);
    repagTimer=setTimeout(function(){
      const root=document.getElementById('editorBody');
      if(root) repaginate(root);
    }, 260);
  }

  /* 悬停看相似题的状态；pinnedQb = 点击锁定的题（鼠标移走也不换） */
  let activeQb=null, activeCtx=null, hideTimer=null, pinnedQb=null;

  /* 退出悬停预览：恢复标题，去掉虚线框。
     force=false 时若存在点击锁定的题，则保持不动（鼠标移走不误切换框选题）。 */
  function exitPreview(root, force){
    clearTimeout(hideTimer);
    if(!force && pinnedQb && root && root.contains(pinnedQb)) return;
    if(activeQb){ activeQb.classList.remove('swapping'); activeQb=null; }
    activeCtx=null; pinnedQb=null;
    if(!root) return;
    const t=root.querySelector('#recoTitle'), s=root.querySelector('#recoSub');
    if(t) t.textContent='推荐题目';
    if(s) s.textContent='';
  }

  /* 点击空白处收起筛选气泡（只在模块加载时绑一次，避免每次重渲染叠加监听） */
  document.addEventListener('click',function(){
    const pop=document.getElementById('filterPop');
    if(!pop||pop.hidden) return;
    pop.hidden=true;
    const b=document.getElementById('filterBtn');
    if(b){ b.classList.remove('on'); b.setAttribute('aria-expanded','false'); }
  });

  /* 手机端批注条默认收起成一个小圆点（css/app.css 里的 body.ed-page 规则）：
     annotate.js 只会在 #anoMini / #anoDock 之间切自己的 inline display，
     这里额外记一个 body.ano-dock-open，让 CSS 知道「老师主动展开了」，不改 annotate.js。 */
  document.addEventListener('click',function(e){
    const t=e.target; if(!t||!t.closest) return;
    if(t.closest('#anoMini button')){ document.body.classList.add('ano-dock-open'); return; }
    if(t.closest('#anoDock [data-act="min"]')){ document.body.classList.remove('ano-dock-open'); }
  },true);
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape') document.body.classList.remove('ano-dock-open');
  },true);

  /* 导出沿用当前讲义的版式、水印和导出记录。 */
  async function doExport(root, kind){
    if(!currentId) return;
    const btn=root.querySelector('#exportBtn');
    if(!btn||btn.disabled) return;
    const more=root.querySelector('#exportMore');
    const label=btn.textContent;
    const handoutId=currentId;
    btn.disabled=true; btn.textContent='生成中…';
    more.disabled=true;
    try{
      if(!window.HandoutExport) throw Error('导出组件未加载，请刷新页面');
      if(window.SplitBank && !SplitBank.isLoaded()) await SplitBank.ensure();
      const stats=await window.HandoutExport[kind](handoutId,{button:btn});
      const fmt={pdf:'PDF',docx:'Word',md:'Markdown'}[kind]||kind;
      Utils.toast('已导出 '+fmt+' · '+stats.questions+' 题 · '+stats.modules+' 个模块'+(stats.watermark?' · 已加隐形水印':''));
    }catch(err){
      Utils.toast('导出失败：'+((err&&err.message)||err));
    }finally{
      btn.disabled=false; btn.textContent=label;
      more.disabled=false;
    }
  }

  function openExportSettings(root){
    const h=Store.handout(currentId); if(!h) return;
    const s=(window.HandoutExport&&HandoutExport.settings(currentId))||{};
    const rows=[];
    h.lectures.forEach(function(L){
      L.blocks.forEach(function(B){
        const mod=Seed.modules.find(function(m){return m.id===B.module;});
        if(!B.qids.length) return;
        const cur=(s.limits&&s.limits[B.module]!=null)?s.limits[B.module]:'';
        rows.push('<div class="row" style="justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid rgba(0,0,0,.07)">'+
          '<span class="small" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+Utils.esc(mod?mod.name:B.module)+'</span>'+
          '<input class="input" type="number" min="0" placeholder="全部 '+B.qids.length+'" value="'+cur+'" data-limit="'+Utils.esc(B.module)+'" style="width:96px;text-align:center"></div>');
      });
    });
    const sw=function(id,label,on){
      return '<label class="row" style="align-items:center;gap:8px;padding:6px 0;cursor:pointer">'+
        '<input type="checkbox" id="'+id+'" '+(on?'checked':'')+'> <span class="small">'+label+'</span></label>';
    };
    const paperOpts=(window.PaperSpecs?PaperSpecs.keys:['A4']).map(k=>{
      const p=PaperSpecs.get(k);
      return '<option value="'+k+'" '+((s.paper||'A4')===k?'selected':'')+'>'+Utils.esc(p.label)+'</option>';
    }).join('');
    Utils.modal(
      '<div class="modal-h">导出版式</div>'+
      '<div style="max-height:56vh;overflow:auto;padding-right:4px">'+
        '<div class="small muted" style="margin:2px 0 8px">这三段是思跃讲义的开头与体例，导出 PDF / Word 共用同一套版式。</div>'+
        '<div class="row" style="align-items:center;gap:8px;padding:6px 0"><span class="small" style="flex:1">纸张大小</span>'+
          '<select class="select" id="exPaper" style="width:170px">'+paperOpts+'</select></div>'+
        sw('exIntro','首页放「思跃教育简介」',s.intro!==false)+
        sw('exToc','自动生成目录（带真实页码）',s.toc!==false)+
        sw('exKnow','每个模块带「知识梳理」',s.knowledge!==false)+
        '<div class="gap-ctl" style="margin:12px 0 6px;padding:12px 14px;border:1px solid var(--line);border-radius:8px;background:#fafbfc">'+
          '<div class="row" style="justify-content:space-between;align-items:center"><span class="small strong">题目作答间距</span>'+
            '<span class="small muted" id="exGapRatioLab">题干高度的 '+Number(s.ansGapRatio||2).toFixed(1)+' 倍</span></div>'+
          '<div class="row" style="align-items:center;gap:10px;margin-top:8px">'+
            '<span class="tiny muted">紧</span>'+
            '<input type="range" id="exGapRatio" class="gap-range" min="1" max="4" step="0.1" value="'+(s.ansGapRatio||2)+'" style="flex:1">'+
            '<span class="tiny muted">松</span></div>'+
          '<div class="tiny muted" style="margin-top:6px">左右拖动滑块，纸面上每题的作答区实时变化；单独的题目还可在正文里拖它右下角的把手微调。</div>'+
        '</div>'+
        '<div class="gap-ctl" style="margin:10px 0 6px;padding:12px 14px;border:1px solid var(--line);border-radius:8px;background:#fafbfc">'+
          '<div class="row" style="justify-content:space-between;align-items:center"><span class="small strong">题与题之间</span>'+
            '<span class="small muted" id="exQgapLab">'+numOr(s.questionGap,18)+' px</span></div>'+
          '<input type="range" id="exQgap" class="gap-range" min="0" max="40" step="1" value="'+(s.questionGap!=null?s.questionGap:18)+'" style="width:100%;margin-top:6px">'+
          '<div class="row" style="justify-content:space-between;align-items:center;margin-top:10px"><span class="small strong">题干与图之间</span>'+
            '<span class="small muted" id="exFigGapLab">'+Number(s.figGap!=null?s.figGap:6)+' px</span></div>'+
          '<input type="range" id="exFigGap" class="gap-range" min="0" max="20" step="1" value="'+(s.figGap!=null?s.figGap:6)+'" style="width:100%;margin-top:6px">'+
          '<div class="row" style="justify-content:space-between;align-items:center;margin-top:10px"><span class="small strong">题图宽度</span>'+
            '<span class="small muted" id="exFigWLab">'+Number(s.figW!=null?s.figW:100)+'%</span></div>'+
          '<input type="range" id="exFigW" class="gap-range" min="50" max="100" step="1" value="'+(s.figW!=null?s.figW:100)+'" style="width:100%;margin-top:6px">'+
          '<div class="tiny muted" style="margin-top:6px">图片题（贴图题）的间距与宽度都在这里调：题与题之间撑开纸面、题干与图收紧留白、缩图能一页多放一道。数据宽的裁图原图只有 90dpi 左右，别缩太小。</div>'+
        '</div>'+
        '<div class="row ex-gap" style="gap:12px;margin:10px 0 4px;flex-wrap:wrap">'+
          '<label class="small" style="flex:1;min-width:180px">页眉 <input class="input" id="exH1" value="'+Utils.esc(s.headerLine1||'')+'" placeholder="自动：学期 · 年级" style="width:100%;margin-top:4px"></label>'+
        '</div>'+
        '<div class="small" style="margin:14px 0 2px;font-weight:600">每个模块最多印几题（跨讲统一）</div>'+
        '<div class="small muted" style="margin-bottom:4px">日常调题量在左侧大纲里点 −/+ 就行，纸面即时变；这里只留给「同一个模块在多讲里都要砍到 N 道」的场合，且只影响导出（留空＝按大纲排的题量）。'+
        rows.join('')+
      '</div>'+
      '<div class="row mt20" style="justify-content:flex-end;gap:8px">'+
        '<button class="btn" id="exCancel">取消</button>'+
        '<button class="btn btn-primary" id="exSave">保存</button>'+
      '</div>'
    );
    document.getElementById('exCancel').onclick=Utils.closeModal;
    /* 拖动间距滑块：即时预览纸面效果，并把值记进设置（保存按钮也会再写一次） */
    const gapSlider=document.getElementById('exGapRatio');
    if(gapSlider) gapSlider.addEventListener('input',function(){
      const r=parseFloat(this.value)||2;
      const lab=document.getElementById('exGapRatioLab');
      if(lab) lab.textContent='题干高度的 '+r.toFixed(1)+' 倍';
      if(window.HandoutExport) HandoutExport.saveSettings(currentId,{ansGapRatio:r});
      applyGapRatio(document.getElementById('editorBody'), r);
      scheduleRepaginate();
    });
    /* 三个版式滑块：题间距 / 题干与图 / 图宽，拖一下纸面立刻变，导出用同一份值 */
    const bindLive=function(id, labId, key, fmt, after){
      const el=document.getElementById(id);
      if(!el) return;
      el.addEventListener('input',function(){
        const v=parseFloat(this.value);
        const lab=document.getElementById(labId);
        if(lab) lab.textContent=fmt(v);
        if(window.HandoutExport) HandoutExport.saveSettings(currentId,{[key]:v});
        const body=document.getElementById('editorBody');
        applyLayoutVars(body);
        if(after) after(body, v);
        scheduleRepaginate();
      });
    };
    bindLive('exQgap','exQgapLab','questionGap',function(v){ return v+' px'; });
    bindLive('exFigGap','exFigGapLab','figGap',function(v){ return v+' px'; });
    bindLive('exFigW','exFigWLab','figW',function(v){ return v+'%'; }, function(body){
      /* 缩图后原图里字变小，留白按新图高重算一遍 */
      applyGapRatio(body, gapRatio());
    });
    document.getElementById('exSave').onclick=function(){
      const limits={};
      Utils.qsa('[data-limit]').forEach(function(inp){
        const v=parseInt(inp.value,10);
        if(v>0) limits[inp.dataset.limit]=v;
      });
      const paperVal=document.getElementById('exPaper').value;
      HandoutExport.saveSettings(currentId,{
        intro:document.getElementById('exIntro').checked,
        toc:document.getElementById('exToc').checked,
        knowledge:document.getElementById('exKnow').checked,
        paper:paperVal,
        ansGapRatio:parseFloat(document.getElementById('exGapRatio').value)||2,
        questionGap:numOr(document.getElementById('exQgap').value,18),
        figGap:numOr(document.getElementById('exFigGap').value,6),
        figW:numOr(document.getElementById('exFigW').value,100),
        headerLine1:document.getElementById('exH1').value.trim(),
        limits:limits
      });
      Utils.closeModal();
      renderBody(root);
      Utils.toast('版式已保存，预览与导出同步生效');
    };
  }

  /* ---- 手机底部动作表 ----
     导出菜单和题目「…」菜单共用：全宽、行高 ≥48px、图标 + 文案 + 一句说明，
     不再从右上角弹小气泡（手机上会被裁掉一半）。 */
  let actSheet=null;
  function closeActionSheet(){
    if(!actSheet) return;
    const m=actSheet; actSheet=null;
    window.removeEventListener('keydown',actKeyFn,true);
    m.classList.remove('on');
    setTimeout(function(){ if(m.parentNode) m.parentNode.removeChild(m); },200);
  }
  function actKeyFn(e){
    if(e.key!=='Escape') return;
    e.preventDefault(); e.stopPropagation(); closeActionSheet();
  }

  function openActionSheet(opt){
    closeActionSheet();
    const rows=(opt.rows||[]).map(function(r,i){
      return '<button class="action-row'+(r.danger?' danger':'')+'" type="button" data-act="'+i+'">'
        + '<span class="action-ico">'+(r.icon||'')+'</span>'
        + '<span class="action-tx"><b>'+Utils.esc(r.label)+'</b>'+(r.desc?'<span>'+Utils.esc(r.desc)+'</span>':'')+'</span>'
        + '</button>';
    }).join('');
    const mask=document.createElement('div');
    mask.className='action-mask';
    mask.innerHTML='<div class="action-sheet" role="dialog" aria-modal="true" aria-label="'+Utils.esc(opt.title||'操作')+'">'
      + '<div class="action-h"><b>'+Utils.esc(opt.title||'')+'</b>'+(opt.sub?'<span>'+Utils.esc(opt.sub)+'</span>':'')+'</div>'
      + rows
      + '<button class="action-row action-cancel" type="button" data-act="cancel">取消</button>'
      + '</div>';
    document.body.appendChild(mask);
    actSheet=mask;
    requestAnimationFrame(function(){ requestAnimationFrame(function(){ if(actSheet===mask) mask.classList.add('on'); }); });
    mask.addEventListener('click',function(e){
      if(e.target===mask){ closeActionSheet(); return; }
      const b=e.target.closest('[data-act]'); if(!b) return;
      const idx=b.dataset.act;
      const row=(idx!=='cancel')?opt.rows[+idx]:null;
      closeActionSheet();
      if(row && row.onClick) row.onClick();
    });
    window.addEventListener('keydown',actKeyFn,true);
  }

  function openExportSheet(root){
    const ic=function(name){ return Icons.icon(name); };
    openActionSheet({
      title:'其他导出格式',
      rows:[
        {icon:ic('book'),label:'Word',desc:'可继续编辑，教研组自己改',onClick:function(){ doExport(root,'docx'); }},
        {icon:ic('templates'),label:'Markdown',desc:'纯文本讲义，方便进资料库',onClick:function(){ doExport(root,'md'); }}
      ]
    });
  }

  /* 手机端换题：把右栏 .reco-panel 整块交给 SwapDrawer 当底部抽屉。
     容器不搬家——renderReco() 的筛选、题源切换、候选篮事件仍然有效。 */
  function openRecoSheet(root){
    const panel=root.querySelector('#recoPanel');
    if(!panel) return;
    if(!activeCtx){ exitPreview(root,true); renderReco(root); }
    SwapDrawer.openSheet(panel,{label:'换题 · 推荐题目'});
  }

  /* 手机端：每道题的换题/删除/间距不再摆一排 22×22 的小图标，
     收进一个 44×44 的「…」，点开是底部动作表（行高 ≥48px）。 */
  function openQMoreSheet(root, qb){
    const ctx={handoutId:currentId, lectureId:qb.dataset.lecture, moduleId:qb.dataset.module, qid:qb.dataset.q};
    const q=Store.question(ctx.qid); if(!q) return;
    const gapNow=parseFloat(getComputedStyle(qb).getPropertyValue('--ans-h'))||62;
    const label=(qb.querySelector('.qnum')||{}).textContent||'这道题';
    const rows=[{
      icon:Icons.icon('editor'), label:'改题干 / 换一道',
      desc:'打开单题面板：改文字，或从相似题里挑一道',
      onClick:function(){ openQuestionSheet(root, ctx); }
    }];
    if(q.src==='split'&&q.img) rows.push({
      icon:Icons.icon('search'), label:'看原题裁图',
      desc:'题库里的原图才准，文字是 OCR 的',
      onClick:function(){
        Utils.modal('<div class="modal-h">原题裁图</div>'+
          '<div class="zoom-wrap"><img src="'+Utils.esc(q.imgSrc||q.img)+'" alt="原题"></div>'+
          '<div class="row mt20" style="justify-content:flex-end"><button class="btn" id="zoomClose3">关闭</button></div>');
        const z=document.getElementById('zoomClose3'); if(z) z.onclick=Utils.closeModal;
      }
    });
    const setGap=function(delta){
      const next=Math.max(36,Math.min(280,Math.round(gapNow+delta)));
      qb.style.setProperty('--ans-h',next+'px');
      GapStore.set(currentId,qb.dataset.q,next);
      Utils.toast('作答间距已调整为 '+next+'px','ok');
      scheduleRepaginate();
    };
    rows.push({icon:Icons.icon('builder'), label:'作答区加高', desc:'每次 +40px，只影响这一道', onClick:function(){ setGap(40); }});
    rows.push({icon:Icons.icon('templates'), label:'作答区收窄', desc:'每次 −40px，只影响这一道', onClick:function(){ setGap(-40); }});
    rows.push({
      danger:true, icon:Icons.icon('empty'), label:'从这一讲移除',
      desc:'只移出这份讲义，题库原题不动',
      onClick:function(){
        const ok=Store.removeQuestionFromLecture(ctx.handoutId, ctx.lectureId, ctx.moduleId, ctx.qid);
        renderBody(root);
        Utils.toast(ok?'已从这一讲移除，题库原题还在':'移除失败', ok?'ok':'err');
      }
    });
    openActionSheet({title:label+' · 题目操作', sub:q.src==='split'?'讲义真题':'生成题', rows:rows});
  }

  function render(root){
    const ctx=App.getContext();
    /* 移动端样式（触控尺寸、批注条收起、换题抽屉）只作用于本页，别波及别的页面 */
    document.body.classList.add('ed-page');
    const hs=Store.handouts();
    currentId=(ctx.handoutId&&Store.handout(ctx.handoutId))?ctx.handoutId:(hs[0]&&hs[0].id);
    const h=currentId?Store.handout(currentId):null;
    const paperOpts=(window.PaperSpecs?PaperSpecs.keys:['A4']).map(k=>{
      const p=PaperSpecs.get(k);
      return `<option value="${k}" ${k===((window.HandoutExport&&HandoutExport.settings(currentId).paper)||'A4')?'selected':''}>${Utils.esc(p.label)}</option>`;
    }).join('');

    root.innerHTML=`
      <div class="page-head ed-head" style="display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap">
        <div class="ed-head-sel">
          <select class="select head-ctrl" id="handoutSel" style="width:260px;max-width:100%;flex:0 1 260px;min-width:150px;padding:0 9px">${hs.map(x=>`<option value="${Utils.esc(x.id)}" ${x.id===currentId?'selected':''}>${Utils.esc(x.title)}</option>`).join('')}</select>
          <select class="select head-ctrl" id="paperSel" ${h?'':'disabled'} title="讲义纸张大小（预览与导出同步）" style="width:150px;max-width:100%;flex:0 1 150px;padding:0 9px">${paperOpts}</select>
        </div>
        <div class="ed-head-act">
          <button class="btn head-ctrl ed-ol" id="olBtn" type="button" ${h?'':'disabled'} aria-pressed="${olOpen()?'true':'false'}" title="展开/收起左侧大纲（拖动讲次、改题量）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M4 12h7M4 17h9"/><circle cx="17.5" cy="7" r="1.2" fill="currentColor" stroke="none"/><circle cx="14.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="17.5" cy="17" r="1.2" fill="currentColor" stroke="none"/></svg><span>大纲</span></button>
          <button class="btn head-ctrl ed-swap" id="swapEntryBtn" type="button" ${h?'':'disabled'} title="换题：从题库挑一道替换" aria-haspopup="dialog">${Icons.icon('swapper')}<span>换题</span></button>
          <button class="btn head-ctrl" id="exportSetBtn" ${h?'':'disabled'} title="简介 / 目录 / 题量 / 页眉">版式设置</button>
          <div class="export-wrap">
            <button class="btn btn-primary head-ctrl" type="button" id="exportBtn" ${h?'':'disabled'}>导出 PDF</button>
            <button class="btn head-ctrl" type="button" id="exportMore" aria-label="其他导出格式" title="其他导出格式" aria-controls="exportMenu" aria-expanded="false" ${h?'':'disabled'}>▾</button>
            <div class="export-menu" id="exportMenu" hidden>
              <button type="button" data-export="docx">Word <span>可继续编辑</span></button>
              <button type="button" data-export="md">Markdown <span>纯文本讲义</span></button>
            </div>
          </div>
        </div>
      </div>
      <div id="editorBody"></div>
    `;
    root.querySelector('#handoutSel').addEventListener('change',e=>{ currentId=e.target.value; SwapCart.clear(); App.setContext({handoutId:currentId}); render(root); });
    root.querySelector('#paperSel').addEventListener('change',e=>{
      if(!currentId||!window.HandoutExport) return;
      HandoutExport.saveSettings(currentId,{paper:e.target.value});
      renderBody(root);
      Utils.toast('纸张已切换为 '+PaperSpecs.get(e.target.value).label+'，导出同步生效','ok');
    });
    root.querySelector('#exportSetBtn').onclick=function(){ if(currentId) openExportSettings(root); };
    /* 大纲开关：收起来把宽度还给纸面，展开状态记在 localStorage，下次进页面照旧 */
    const olBtn=root.querySelector('#olBtn');
    if(olBtn) olBtn.onclick=function(){
      const lay=root.querySelector('#edLayout');
      const open=!(lay&&lay.classList.contains('ol-on'));
      setOlOpen(root,open);
    };
    /* 手机端「换题」：把右栏推荐面板临时变成底部抽屉（≤820px 面板默认隐藏） */
    const swapBtn=root.querySelector('#swapEntryBtn');
    if(swapBtn) swapBtn.onclick=function(){ openRecoSheet(root); };
    const expBtn=root.querySelector('#exportBtn'), expMore=root.querySelector('#exportMore'), expMenu=root.querySelector('#exportMenu');
    const closeFormats=function(){
      expMenu.hidden=true;
      expMore.setAttribute('aria-expanded','false');
      document.removeEventListener('pointerdown',outsideFormats);
      document.removeEventListener('keydown',escapeFormats);
    };
    const outsideFormats=function(e){
      if(!expMenu.parentElement.contains(e.target)) closeFormats();
    };
    const escapeFormats=function(e){
      if(e.key!=='Escape') return;
      closeFormats();
      if(expMore.isConnected) expMore.focus();
    };
    expBtn.onclick=function(){ closeFormats(); doExport(root,'pdf'); };
    expMore.onclick=function(){
      if(isNarrow()){ openExportSheet(root); return; }
      if(!expMenu.hidden){ closeFormats(); return; }
      expMenu.hidden=false;
      expMore.setAttribute('aria-expanded','true');
      document.addEventListener('pointerdown',outsideFormats);
      document.addEventListener('keydown',escapeFormats);
    };
    expMenu.querySelectorAll('[data-export]').forEach(function(item){
      item.onclick=function(){ closeFormats(); doExport(root,item.dataset.export); };
    });
    /* 讲义真题（1,400 多道带原图）是编辑页的主要题源：进页面就并行拉，
       拉完再画正文，免得纸面里引用的真题先闪成「无题」 */
    const body=root.querySelector('#editorBody');
    if(h){
      const pending = [];
      if (window.Real?.teachingBankReady()) {
        const modules = h.lectures.filter(l => !l.blocks.some(block => block.sec))
          .flatMap(l => l.blocks.map(block => block.module));
        if (modules.length) pending.push(Store.prepareModuleQuestions(modules));
      }
      if(window.SplitBank && !SplitBank.isLoaded()){
        body.innerHTML='<div class="empty"><div class="empty-title">正在读取讲义真题…</div><div class="empty-desc">1,400 多道，每题带原题裁图</div></div>';
        pending.push(SplitBank.ensure());
      }
      if (pending.length) Promise.allSettled(pending).then(() => {
        if (body.isConnected && currentId === h.id) renderBody(root);
      });
      else renderBody(root);
    }
    else body.innerHTML='<div class="empty"><div class="empty-ico">'+Icons.icon('editor')+'</div><div class="empty-title">还没有讲义</div><div class="empty-desc">先到「自动组讲义」生成一份框架</div><button class="btn btn-primary mt16" id="goBuild">去组讲义</button></div>';
    const gb=root.querySelector('#goBuild'); if(gb) gb.onclick=()=>App.navigate('builder');
  }

  function renderBody(root){
    const h=Store.handout(currentId); if(!h)return;
    /* 纸面整块重画：之前打开的换题抽屉里的节点会作废，先收掉 */
    if(window.SwapDrawer && SwapDrawer.closeSheet) SwapDrawer.closeSheet();
    const box=root.querySelector('#editorBody');
    /* 纸面马上要重画，之前悬停/选中的节点都作废 */
    activeQb=null; activeCtx=null; pinnedQb=null;
    const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const cn = n => CN[n] || String(n);
    const lecHead = (title, i) => {
      const m = /^第\s*(\d+)\s*讲\s*[·:：-]?\s*/.exec(String(title || ''));
      const t = String(title || '').replace(/^第\s*\d+\s*讲\s*[·:：-]?\s*/, '');
      return '第' + cn(m ? Number(m[1]) : i) + '讲　' + t;
    };
    const SEC_NAME = {'@practice':'课后练习', '@consolidate':'巩固提升'};
    const modName = id => SEC_NAME[id] || (()=>{ const m = Seed.modules.find(x => x.id === id); return m ? m.name : id; })();
    /* 目录里讲末的分节显示中文 sec，不露 @practice 这类内部 id */
    const tocName = B => (B.sec ? SEC_NAME[B.module] || B.sec : modName(B.module));
    /* 例子编号：组讲义时按「例一 + 每例几道练习」排过序，B.labels 优先 */
    const qLabel = (i, B) => (B && B.labels && B.labels[i]) ? B.labels[i] : (i % 2 ? '练' : '例') + (Math.floor(i / 2) + 1);
    const H_GRADE = h.grade || '';
    const termLine = (h.year || new Date().getFullYear()) + ' ' + (/下/.test(h.term || '') ? '春季' : '秋季');
    const introHtml = function () {
      const I = window.SIYUE_INTRO || { title: '思跃教育 简介', paragraphs: [] };
      return '<div class="p-intro-h">' + Utils.esc(I.title) + '</div>' +
        I.paragraphs.map(function (t) { return '<p>' + Utils.esc(t) + '</p>'; }).join('');
    };

    /* 目录只列真的会印出来的块：大纲里把某块调到 0 题，目录不该还挂着它 */
    const tocHtml = h.lectures.map((L, li) =>
      `<div class="p-toc-row lv1"><span>${Utils.esc(lecHead(L.title, li + 1))}</span></div>` +
      L.blocks.filter(B => Store.blockCount(B) > 0)
        .map(B => `<div class="p-toc-row lv2"><span>${Utils.esc(tocName(B))}</span></div>`).join('')
    ).join('');

    /* 纸张规格：和导出共用 window.PaperSpecs。切换即时改预览，导出读同一份设置。 */
    const es = (window.HandoutExport && HandoutExport.settings(currentId)) || {};
    const paper = window.PaperSpecs ? PaperSpecs.get(es.paper) : { key:'A4', label:'A4 · 210×297mm', wMm:210, hMm:297, ratio:'210 / 297' };
    const paperCss = `--paper-w:${Math.round(paper.wMm*3.7795)}px;--paper-ratio:${paper.ratio}`;
    const sheetTag = Utils.esc(paper.label);
    /* 页面元素文字：老师改过的用改后 HTML，没改过用默认。元素带 data-pt，
       第一次点击选中文本框，第二次点击进入编辑（两段式），编辑时浮出 Word 工具条。 */
    const PT = function(key, fallback){
      const saved = Store.pageText(currentId, key);
      const pos = Store.pagePos(currentId, key);
      const style = pos ? ` style="transform:translate(${Number(pos.x)||0}px,${Number(pos.y)||0}px)"` : '';
      return `<span class="pt" data-pt="${Utils.esc(key)}"${style} title="点一次选中 · 可拖动 · 再点一次编辑">${(saved && Store.draft?.(currentId) ? window.siyueDraftSafeMarkup(saved) : saved) || fallback}</span>`;
    };

    const consolidation = Store.consolidationQuestions(h);

    box.innerHTML=`
      <div class="editor-layout${olOpen()?' ol-on':''}" id="edLayout">
        ${outlineHtml(h)}
        <div>
          <div class="paper" style="${paperCss}">
            <div class="p-cover p-sheet" data-paper="${sheetTag}">
              <div class="sy-head">
                <img class="sy-logo" src="js/export/vendor/siyue-logo.png" alt="思跃培优">
                <div class="sy-head-r">${Utils.esc(termLine)} · ${Utils.esc(h.grade)} · ${Utils.esc(h.region || '广州')}教研室 编</div>
              </div>
              <div class="sy-rule"></div>
              <div class="p-brand">${PT('cover.brand', Utils.esc('思跃培优 · 教研出品'))}</div>
              <div class="p-title">${PT('cover.title', Utils.esc(h.title))}</div>
              <div class="p-meta">${PT('cover.meta', Utils.esc(termLine)+' · '+Utils.esc(h.grade)+' · 数学 · 教师用讲义')}</div>
            </div>

            <div class="p-intro-page p-sheet" id="pIntroPage" data-paper="${sheetTag}">
              <div class="sy-head">
                <img class="sy-logo" src="js/export/vendor/siyue-logo.png" alt="思跃培优">
                <div class="sy-head-r">${Utils.esc(termLine)} · ${Utils.esc(h.grade)} · ${Utils.esc(h.region || '广州')}教研室 编</div>
              </div>
              <div class="sy-rule"></div>
              <div class="p-intro" id="pIntro">${PT('intro', introHtml())}</div>
              <button class="link-btn p-intro-toggle" id="pIntroBtn">收起简介</button>
            </div>

            <div class="p-toc p-sheet" data-paper="${sheetTag}">
              <div class="p-toc-h">目　录</div>
              <div class="p-toc-body on" id="pToc">${tocHtml}</div>
            </div>

            ${h.lectures.map((L,li)=>{
              /* 大纲里把某块调到 0 题的，纸面直接不排它；模块编号按「能印出来的块」
                 重新数，不然会出现「模块一跳过、模块三」这种断号 */
              const vis = L.blocks.map((B,bi)=>({B:B,bi:bi,n:Store.blockCount(B)})).filter(o=>o.n>0);
              const rows = vis.map((o,k)=>{
                const qs = Store.questionsInOrder(o.B.qids.slice(0,o.n));
                const labels = qs.map((q,i)=>qLabel(i,o.B));
                const range = labels.length ? (labels.length>1 ? labels[0]+'-'+labels[labels.length-1] : labels[0]) : '—';
                const name = o.B.sec || modName(o.B.module);
                return `<tr><td>${o.B.sec?'—':'模块'+cn(k+1)}</td><td>${Utils.esc(name)}</td><td>${range}</td></tr>`;
              }).join('');
              const endStart = vis.findIndex(o => !!o.B.sec);
              const autoConsol = consolidation[L.id] || [];
              return `<div class="lecture p-sheet" id="lec-${Utils.esc(L.id)}" data-lec="${Utils.esc(L.id)}" data-paper="${sheetTag}">
                <div class="lec-runhead"><img class="sy-logo" src="js/export/vendor/siyue-logo.png" alt="思跃培优"><span class="lec-runhead-r">${Utils.esc(termLine)} · ${Utils.esc(h.grade)} · ${Utils.esc(h.region || '广州')}教研室 编</span></div>
                <div class="lec-h">${PT('lec.'+L.id+'.title', Utils.esc(lecHead(L.title, li+1)))}</div>
                ${rows?`<table class="lec-tbl"><thead><tr><th>模块</th><th>方法</th><th>例题范围</th></tr></thead><tbody>${rows}</tbody></table>`:''}
                ${vis.map((o,k)=>{
                  const B=o.B, bi=o.bi;
                  /* 讲末的练习题/巩固题块：标题在上面，题目照样要排。
                     旧版这里 return 了标题就收工，练习题整块看不见（导出却印着），
                     现在标题和块一起画。 */
                  const secHead = (k===endStart)
                    ? `<div class="lec-consol-h">课后巩固提升 <span>根据本讲例题与练习自动组卷</span></div>` : '';
                  const mod=Seed.modules.find(m=>m.id===B.module);
                  const qs=Store.questionsInOrder(B.qids.slice(0,o.n));
                  /* 这道题如果改写过题干，用改写的；没改写才用题库原文 */
                  const txtOf = q => (B.texts && B.texts[q.id]) ? B.texts[q.id] : '';
                  const kps=[]; qs.forEach(q=>(q.knowledgePoints||[]).forEach(k=>{ if(kps.indexOf(k)<0) kps.push(k); }));
                  const note='【知识梳理】'+modName(B.module)+'：'+(kps.length?kps.slice(0,6).join('、')+'。先明确定义与判定，再按例题归纳通法与易错点。':'先明确本模块的定义与判定方法，再按例题归纳通法与易错点。');
                  const mhKey='lec.'+L.id+'.blk.'+bi+'.head';
                  const head = B.sec
                    ? `<div class="mod-h sec-h">${PT(mhKey, Utils.esc(B.sec))}</div>`
                    : `<div class="mod-h">${PT(mhKey, '【模块'+cn(k+1)+'】'+Utils.esc(mod?mod.name:B.module))}</div>`;
                  return `${secHead}<div class="mod-frame" data-blk="${Utils.esc(L.id)}:${bi}">
                    ${head}
                      ${qs.length?qs.map((q,qi)=>{
                        const own=txtOf(q);
                        /* 真题的裁图里印着原题面，没改写就不排文字；改写过则把新文字排在图上方 */
                        const shown=own||(q.src==='split'?'':q.stem);
                        /* 讲义正文只留【例N】编号与题干：题型/难度/年级/地区/知识点/来源这些
                           是给推荐系统用的标签，不该印进学生讲义（第三轮批注）。作答空隙由
                           .qblock 的 min-height + 底部浅线提供，老师可在导出设置里调高。 */
                        const savedGap=GapStore.get(currentId,q.id);
                        return `<div class="qblock${q.src==='split'?' qblock-fig':''}${own?' qb-edited':''}" data-q="${q.id}" data-lecture="${Utils.esc(L.id)}" data-module="${Utils.esc(B.module)}"${savedGap?` style="--ans-h:${savedGap}px"`:''}>
                          <div class="qblock-head"><span class="qnum">【${Utils.esc(qLabel(qi,B))}】</span><span class="qtext">${shown?Utils.esc(shown):''}</span></div>
                          ${q.src==='split'&&q.img?`<div class="qfig"><img decoding="async" src="${Utils.esc(q.imgSrc||q.img)}" alt="原题" data-zoom="${Utils.esc(q.imgSrc||q.img)}"></div>`:''}
                          <button class="qblock-edit" type="button" data-edit="${q.id}" title="改题干 / 换一道">${Icons.icon('editor')}</button>
                          <button class="qblock-more" type="button" data-qmore="${q.id}" aria-haspopup="menu" aria-label="题目操作"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg></button>
                          <div class="q-gap-handle" data-gap="${q.id}" title="左右拖动调整作答间距"><i></i></div>
                        </div>`;
                      }).join(''):'<div class="small muted" style="padding:2px 0 6px">该模块题库暂无可匹配题目，点题目上的笔改题干，或在推荐区换一道</div>'}
                    ${B.sec?'':`<div class="mod-note">${PT('lec.'+L.id+'.blk.'+bi+'.note', Utils.esc(note))}</div>`}
                  </div>`;
                }).join('')}
                ${autoConsol.length?`<div class="lec-consol-h">课后巩固提升 <span>根据本讲例题与练习自动组卷</span></div>
                  <div class="mod-frame">${autoConsol.map((q,qi)=>`<div class="qblock" data-q="${q.id}" data-lecture="${Utils.esc(L.id)}" data-module="${Utils.esc(L.blocks[0]?L.blocks[0].module:'')}">
                    <div class="qblock-head"><span class="qnum">【巩固${cn(qi+1)}】</span><span class="qtext">${Utils.esc(q.stem||'')}</span></div>
                    <button class="qblock-edit" type="button" data-edit="${q.id}" title="改题干 / 换一道">${Icons.icon('editor')}</button>
                    <button class="qblock-more" type="button" data-qmore="${q.id}" aria-haspopup="menu" aria-label="题目操作"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg></button>
                  </div>`).join('')}</div>`:''}
              </div>`;
            }).join('')}
          </div>
        </div>

        <div class="card reco-panel" id="recoPanel">
          <div class="sheet-grab" aria-hidden="true"></div>
          <div class="card-head"><div><div class="card-title" id="recoTitle">推荐题目</div></div>
            <button class="basket-chip" id="basketBtn" type="button" title="查看候选篮，决定用哪一道">${Icons.icon('cart')}<span>候选篮</span><b>0</b></button>
            <button class="icon-btn sheet-close" type="button" data-sheet-close aria-label="收起换题" title="收起"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
          </div>
          <div class="card-pad" style="padding-bottom:10px">
            <div class="reco-src" id="recoSrc" role="tablist">
              <button type="button" class="reco-tab on" data-src="split">讲义真题<b id="cntSplit">1,449</b></button>
              <button type="button" class="reco-tab" data-src="gen">生成题<b id="cntGen">12 万</b></button>
            </div>
            <div class="reco-search">
              <input class="input" id="recoKw" placeholder="搜索题目 / 知识点…">
              <div class="filter-wrap">
                <button class="icon-btn" id="filterBtn" type="button" title="筛选（题型 / 学科 / 年级 / 难度）" aria-expanded="false"></button>
                <div class="filter-pop" id="filterPop" hidden>
                  <div class="filter-row"><span class="filter-lab">题型</span>
                    <select class="select" id="fType"><option value="">全部题型</option><option>选择题</option><option>填空题</option><option>解答题</option></select>
                  </div>
                  <div class="filter-row" id="fSubjRow"><span class="filter-lab">学科</span>
                    <select class="select" id="fSubj"><option value="">全部学科</option><option>数学</option><option>物理</option></select>
                  </div>
                  <div class="filter-row"><span class="filter-lab">年级</span>
                    <select class="select" id="fGrade"><option value="">全部年级</option>${[...new Set(Seed.textbooks.map(t=>t.grade))].map(g=>`<option>${g}</option>`).join('')}</select>
                  </div>
                  <div class="filter-row" id="fDiffRow"><span class="filter-lab">难度</span>
                    <select class="select" id="fDiff"><option value="">全部难度</option>${[1,2,3,4,5].map(d=>`<option value="${d}">${Utils.diffText(d)}</option>`).join('')}</select>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="card-pad" id="recoList" style="border-top:1px solid var(--line);max-height:640px;overflow:auto"></div>
        </div>
      </div>
    `;
    /* 默认作答间距 = 题目内容高度的 2 倍（可在版式设置里拖动调整）；单独拖过的用已存值 */
    applyLayoutVars(box);
    applyGapRatio(box, gapRatio());
    /* 整块重画了：上一轮的「分页前」快照作废，否则图片加载后的重排会把旧内容搬回来 */
    LEC_ORIGIN.clear(); repagCount=0;
    paginateLectures(root);
    bindOutline(root);
    const ib = root.querySelector('#pIntroBtn');
    if (ib) ib.onclick = function () {
      const box2 = root.querySelector('#pIntro');
      const off = box2.classList.toggle('off');
      ib.textContent = off ? '展开简介' : '收起简介';
    };
    /* 推荐区默认按手头讲义的年级筛一下：真题源里七/八/九年级和未标注混在一起，
       不筛的话七年级数学讲义第一条会冒出九年级物理的题。老师随时可以改回「全部年级」。 */
    const fg=root.querySelector('#fGrade');
    if(fg && H_GRADE && [...fg.options].some(o=>o.value===H_GRADE)) fg.value=H_GRADE;
    renderReco(root);
    syncBasket(root);
    root.querySelector('#recoKw').addEventListener('input',()=>{ exitPreview(root, true); renderReco(root); });
    ['#fType','#fSubj','#fGrade','#fDiff'].forEach(function(sel){
      const el=root.querySelector(sel); if(!el) return;
      el.addEventListener('change',()=>{ exitPreview(root, true); renderReco(root); syncFilterDot(root);});
    });
    Utils.qsa('#recoSrc .reco-tab',root).forEach(function(b){
      b.addEventListener('click',function(){
        recoSrc=b.dataset.src;
        Utils.qsa('#recoSrc .reco-tab',root).forEach(x=>x.classList.toggle('on',x===b));
        syncSrcUi(root); exitPreview(root, true); renderReco(root); syncFilterDot(root);
      });
    });
    syncSrcUi(root);

    /* 筛选：默认收起，只有一个漏斗图标；有生效条件时按钮高亮并带小圆点 */
    const fBtn=root.querySelector('#filterBtn'), fPop=root.querySelector('#filterPop');
    fBtn.innerHTML=Icons.icon('filter')+'<i class="dot" hidden></i>';
    fBtn.addEventListener('click',function(e){
      e.stopPropagation();
      const open=fPop.hidden;
      fPop.hidden=!open;
      fBtn.classList.toggle('on',open);
      fBtn.setAttribute('aria-expanded',open?'true':'false');
    });
    fPop.addEventListener('click',e=>e.stopPropagation());
    function syncFilterDot(r){
      const active=!!(r.querySelector('#fGrade').value||r.querySelector('#fDiff').value||r.querySelector('#fType').value||r.querySelector('#fSubj').value);
      fBtn.querySelector('.dot').hidden=!active;
    }
    /* 真题源没有「难度」，学科只对真题有意义：按题源切换显示哪些筛选项 */
    function syncSrcUi(r){
      const s=r.querySelector('#fSubjRow'), d=r.querySelector('#fDiffRow');
      if(s) s.style.display = recoSrc==='split' ? '' : 'none';
      if(d) d.style.display = recoSrc==='split' ? 'none' : '';
      const n=r.querySelector('#cntSplit');
      if(n && window.SplitBank && SplitBank.isLoaded()){
        const st=SplitBank.stats();
        n.textContent=st.total.toLocaleString();
      }
    }
    root.__syncFilterDot=syncFilterDot;
    root.__syncSrcUi=syncSrcUi;

    /* 正文区的点击 / 悬停全部委托在 #editorBody 上，只在首次渲染时绑一次。
       renderBody 每次换题都会重画纸面，绑在 box 上不加守卫会越积越多，
       一次点击触发好几遍。 */
    if(!box.__bound){ box.__bound=1; bindDelegates(root,box); }
    /* 纸面上的题干也排版公式（改写过的和题库原文都可能带 TeX） */
    if(window.MathText){
      box.querySelectorAll('.qtext').forEach(function(el){
        MathText.render(el, el.textContent);
      });
    }
  }

  /* ---- 正文区交互：候选篮 / 加题 / 放大 / 换题 / 单题面板 ---- */
  function bindDelegates(root, box){
    const isPhone = () => window.matchMedia('(max-width:820px)').matches;
    let enterTimer=null;

    function sheetFor(qb){
      if(!qb) return;
      openQuestionSheet(root,{
        handoutId:currentId,
        lectureId:qb.dataset.lecture,
        moduleId:qb.dataset.module,
        qid:qb.dataset.q
      });
    }

    /* 悬停/点按某道题：虚线框 + 右侧切相似题。
       pinned=true 表示点击锁定：鼠标移走、悬停别的题都不再改动框选。 */
    function activate(qb, pinned){
      if(qsMask) return;                 /* 单题面板开着，别在背后又切一遍相似题 */
      if(pinnedQb && !pinned && pinnedQb!==qb) return;  /* 已锁定：悬停不抢 */
      if(activeQb===qb){ if(pinned) pinnedQb=qb; return; }
      exitPreview(root, true);
      activeQb=qb;
      if(pinned) pinnedQb=qb;
      qb.classList.add('swapping');
      activeCtx={handoutId:currentId, lectureId:qb.dataset.lecture, moduleId:qb.dataset.module, qid:qb.dataset.q};
      renderSimilar(root, qb.dataset.q);
    }
    function scheduleExit(){
      clearTimeout(enterTimer); clearTimeout(hideTimer);
      hideTimer=setTimeout(function(){
        if(pinnedQb) return;             /* 点击锁定的题：鼠标移走保持框选 */
        const panel=root.querySelector('.reco-panel');
        if(panel && panel.matches(':hover')) return;   /* 鼠标已移到右侧面板：保持预览 */
        exitPreview(root, true);
        renderReco(root);
      },200);
    }
    function scheduleEnter(qb){
      clearTimeout(enterTimer); clearTimeout(hideTimer);
      if(activeQb===qb) return;
      enterTimer=setTimeout(function(){ activate(qb, false); },140);   /* 稍微停留才触发，扫过不闪 */
    }

    box.addEventListener('mouseover',function(e){
      const t=e.target; if(!t.closest) return;
      const qb=t.closest('.qblock');
      if(qb){ if(qb!==activeQb) scheduleEnter(qb); return; }
      if(t.closest('.reco-panel')) clearTimeout(hideTimer);
    });
    box.addEventListener('mouseout',function(e){
      const t=e.target; if(!t.closest) return;
      const to=e.relatedTarget;
      const inPanel=to&&to.closest&&to.closest('.reco-panel');
      const qb=t.closest('.qblock');
      if(qb){
        if(to && (qb.contains(to)||inPanel)) return;
        scheduleExit(); return;
      }
      if(t.closest('.reco-panel') && !inPanel) scheduleExit();
    });

    /* 点题目：手机直接开单题面板；桌面单击锁定框选（鼠标移走不再切换） */
    Utils.on(box,'click','.qblock',function(e,n){
      if(e.target.closest('[data-zoom],[data-edit],[data-qmore]')) return;   /* 放大/编辑/更多按钮各自处理 */
      if(isPhone()){ sheetFor(n); return; }
      if(pinnedQb===n){ return; }        /* 已锁定同一题：保持，不重置 */
      activate(n, true);
    });

    /* 手机端「…」：题目的换题 / 移除 / 作答间距都在底部动作表里 */
    Utils.on(box,'click','[data-qmore]',function(e,n){
      e.stopPropagation();
      const qb=n.closest('.qblock'); if(!qb) return;
      openQMoreSheet(root, qb);
    });

    /* 题目右上角那支笔：桌面和手机都能用 */
    Utils.on(box,'click','[data-edit]',function(e,n){
      e.stopPropagation();
      sheetFor(n.closest('.qblock'));
    });

    /* ---- 页面元素文字：两段式编辑 + Word 工具条 ----
       第 1 次点击：选中这个元素所在的文本框（出现蓝框 + 工具条）。
       第 2 次点击同一个框：进入 contenteditable，出现 Word 常用编辑工具。
       编辑时工具条常驻，改完点「完成」写回讲义并同步预览/导出。 */
    let ptSel=null, ptEdit=null, ptBar=null;
    const PT_TOOLS=[
      ['bold','B','加粗'],['italic','I','斜体'],['underline','U','下划线'],
      ['justifyLeft','≡','左对齐'],['justifyCenter','☰','居中'],['justifyRight','≣','右对齐'],
      ['insertUnorderedList','• 列表','项目符号'],['insertOrderedList','1. 列表','编号']
    ];
    function ptCloseToolbar(){
      if(ptBar && ptBar.parentNode) ptBar.parentNode.removeChild(ptBar);
      ptBar=null;
    }
    function ptClearSel(){
      if(ptSel) ptSel.classList.remove('pt-sel');
      if(ptEdit){ ptEdit.classList.remove('pt-editing'); ptEdit.removeAttribute('contenteditable'); ptEdit=null; }
      ptSel=null; ptCloseToolbar();
    }
    function ptExitEdit(save){
      if(!ptEdit) return;
      const el=ptEdit, key=el.dataset.pt;
      el.removeAttribute('contenteditable'); el.classList.remove('pt-editing');
      ptEdit=null;
      if(save) Store.setPageText(currentId, key, el.innerHTML);
      ptCloseToolbar();
      el.classList.add('pt-sel'); ptSel=el;
      renderPtToolbar(el, false);
    }
    function renderPtToolbar(el, editing){
      ptCloseToolbar();
      ptBar=document.createElement('div');
      ptBar.className='pt-bar'+(editing?' pt-bar-on':'');
      const r=el.getBoundingClientRect();
      ptBar.style.left=Math.max(8, Math.min(window.innerWidth-230, r.left))+'px';
      ptBar.style.top=Math.max(8, r.top-40)+'px';
      let html='';
      if(editing){
        html+='<select class="pt-font" title="字号"><option value="2">小</option><option value="3" selected>中</option><option value="5">大</option><option value="6">特大</option></select>';
        html+='<input type="color" class="pt-color" value="#222222" title="字色">';
        PT_TOOLS.forEach(t=>{ html+='<button type="button" data-pt-cmd="'+t[0]+'" title="'+t[2]+'">'+t[1]+'</button>'; });
        html+='<button type="button" class="pt-done" data-pt-done title="完成编辑">完成</button>';
      } else {
        const pos=Store.pagePos(currentId, el.dataset.pt);
        html='<span class="pt-bar-hint">可拖动 · 再点一次编辑</span>';
        if(pos) html+='<button type="button" data-pt-reset title="复位位置">复位</button>';
        html+='<button type="button" class="pt-done" data-pt-edit>编辑</button>';
      }
      ptBar.innerHTML=html;
      document.body.appendChild(ptBar);
      /* 工具条按钮：mousedown 阻止默认，避免失焦丢选区 */
      ptBar.addEventListener('mousedown',function(e){ if(e.target.closest('button')) e.preventDefault(); });
      ptBar.addEventListener('click',function(e){
        const cmd=e.target.closest('[data-pt-cmd]');
        if(cmd && ptEdit){ document.execCommand(cmd.dataset.ptCmd,false,null); ptEdit.focus(); return; }
        const fsz=e.target.closest('.pt-font');
        if(fsz && ptEdit){ return; }
        const clr=e.target.closest('.pt-color');
        if(clr && ptEdit){ return; }
        if(e.target.closest('[data-pt-done]')){ ptExitEdit(true); return; }
        if(e.target.closest('[data-pt-reset]') && ptSel){
          Store.setPagePos(currentId, ptSel.dataset.pt, 0, 0);
          ptSel.style.transform='';
          renderPtToolbar(ptSel, false);
          Utils.toast('已复位到原位置','ok'); return;
        }
        if(e.target.closest('[data-pt-edit]') && ptSel){ ptEnterEdit(ptSel); return; }
      });
      ptBar.querySelector('.pt-font')?.addEventListener('change',function(){
        if(ptEdit){ ptEdit.focus(); document.execCommand('fontSize',false,this.value); }
      });
      ptBar.querySelector('.pt-color')?.addEventListener('input',function(){
        if(ptEdit){ ptEdit.focus(); document.execCommand('foreColor',false,this.value); }
      });
    }
    function ptEnterEdit(el){
      if(ptEdit && ptEdit!==el) ptExitEdit(true);
      if(ptSel && ptSel!==el) ptSel.classList.remove('pt-sel');
      ptSel=el; ptEdit=el;
      el.setAttribute('contenteditable','true');
      el.classList.add('pt-editing');
      el.focus();
      /* 光标放到末尾 */
      const rng=document.createRange(); rng.selectNodeContents(el); rng.collapse(false);
      const sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(rng);
      renderPtToolbar(el, true);
    }
    /* 已选中的文本框可自由拖动：按住拖改位置，松手存进讲义（相对原位的 dx/dy）。
       未选中时按下不拖（先完成「选中」那一次点击）；编辑态不拖（否则拖成了选字）。 */
    let ptDrag=null, ptDragged=false;
    Utils.on(box,'pointerdown','.pt',function(e,n){
      if(ptEdit===n) return;
      if(ptSel!==n) { ptDragged=false; return; }
      const pos=Store.pagePos(currentId, n.dataset.pt)||{x:0,y:0};
      ptDrag={el:n, sx:e.clientX, sy:e.clientY, bx:pos.x, by:pos.y, moved:false};
      ptDragged=false;
      try{ n.setPointerCapture(e.pointerId); }catch(err){}
    });
    box.addEventListener('pointermove',function(e){
      if(!ptDrag) return;
      const dx=e.clientX-ptDrag.sx, dy=e.clientY-ptDrag.sy;
      if(!ptDrag.moved && Math.abs(dx)+Math.abs(dy)<4) return;
      ptDrag.moved=true; ptDragged=true;
      ptDrag.el.style.transform=`translate(${ptDrag.bx+dx}px,${ptDrag.by+dy}px)`;
      if(ptBar){ const r=ptDrag.el.getBoundingClientRect(); ptBar.style.top=Math.max(8,r.top-40)+'px'; ptBar.style.left=Math.max(8,Math.min(window.innerWidth-230,r.left))+'px'; }
    });
    const ptDragEnd=function(){
      if(!ptDrag) return;
      const d=ptDrag; ptDrag=null;
      if(!d.moved) return;
      let x=d.bx, y=d.by;
      const m=/translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(d.el.style.transform||'');
      if(m){ x=parseFloat(m[1]); y=parseFloat(m[2]); }
      Store.setPagePos(currentId, d.el.dataset.pt, x, y);
      Utils.toast('文本框位置已保存','ok');
    };
    box.addEventListener('pointerup',ptDragEnd);
    box.addEventListener('pointercancel',ptDragEnd);

    Utils.on(box,'click','.pt',function(e,n){
      e.stopPropagation();
      if(ptDragged){ ptDragged=false; return; }   /* 刚才是拖动，不要再进入编辑 */
      if(n.closest('.qblock')) return;
      if(ptEdit===n) return;              /* 已在编辑这个框 */
      if(ptSel===n){ ptEnterEdit(n); return; }   /* 第二次点击 → 进入编辑 */
      if(ptEdit) ptExitEdit(true);
      if(ptSel) ptSel.classList.remove('pt-sel');
      ptSel=n; n.classList.add('pt-sel');
      renderPtToolbar(n, false);
    });
    /* 点空白处收起选中（编辑中点空白先保存退出编辑） */
    box.addEventListener('click',function(e){
      if(e.target.closest('.pt')||e.target.closest('.pt-bar')) return;
      if(ptEdit){ ptExitEdit(true); return; }
      if(ptSel){ ptClearSel(); }
    });
    /* 切页/滚动时收起工具条，避免它浮在错误位置 */
    window.addEventListener('scroll',function(){ if(ptBar){ const el=ptEdit||ptSel; if(el){ const r=el.getBoundingClientRect(); ptBar.style.top=Math.max(8,r.top-40)+'px'; ptBar.style.left=Math.max(8,Math.min(window.innerWidth-230,r.left))+'px'; } } },{passive:true});

    /* 桌面上双击题目也能开 */
    box.addEventListener('dblclick',function(e){
      const t=e.target; if(!t.closest||t.closest('[data-zoom]')) return;
      const qb=t.closest('.qblock');
      if(qb) sheetFor(qb);
    });

    /* 候选篮：加进去、再移出，最后在「换题预览」里定稿 */
    Utils.on(box,'click','[data-cart]',function(e,n){
      e.stopPropagation();
      if(!activeCtx){ Utils.toast('先点一下要换的那道题','err'); return; }
      const c=Store.question(n.dataset.cart);
      if(!c) return;
      if(SwapCart.has(c.id)){ SwapCart.remove(c.id); Utils.toast('已移出候选篮'); }
      else { SwapCart.add(c,activeCtx,srcLabel(activeCtx.qid)); Utils.toast('已加入候选篮（'+SwapCart.count()+' 道）','ok'); }
      syncBasket(root);
      renderSimilar(root,activeCtx.qid);
    });

    Utils.on(box,'click','#basketBtn',function(){
      if(!SwapCart.count()) return;
      SwapDrawer.openBasket(function(){ renderBody(root); });
    });

    Utils.on(box,'click','[data-add]',function(e,n){
      /* 题卡里的放大图 / 候选篮 / 直接换，都不要再顺带把题加进第一讲 */
      if(e.target.closest('[data-zoom],[data-cart],[data-swapin]')) return;
      const h=Store.handout(currentId); if(!h||!h.lectures.length) return;
      const L=h.lectures[0];
      Store.addQuestionToLecture(h.id,L.id,n.dataset.add,L.blocks[0]?L.blocks[0].module:Seed.modules[0].id);
      Utils.toast('已加入第一讲','ok'); renderBody(root);
    });

    /* 原题裁图：点一下放大看（真题的图才是准的，题干是 OCR 的） */
    Utils.on(box,'click','[data-zoom]',function(e,n){
      e.stopPropagation(); e.preventDefault();
      Utils.modal('<div class="modal-h">原题裁图</div>'+
        '<div class="zoom-wrap"><img src="'+Utils.esc(n.dataset.zoom)+'" alt="原题"></div>'+
        '<div class="row mt20" style="justify-content:flex-end"><button class="btn" id="zoomClose">关闭</button></div>');
      const c=document.getElementById('zoomClose'); if(c) c.onclick=Utils.closeModal;
    });

    /* 右侧相似题里点「换」：就地替换 */
    Utils.on(box,'click','[data-swapin]',function(e,n){
      if(!activeCtx) return;
      e.stopPropagation();
      const ok=Store.swapQuestion(activeCtx.handoutId,activeCtx.lectureId,activeCtx.moduleId,activeCtx.qid,n.dataset.swapin);
      if(!ok){ Utils.toast('换题失败','err'); return; }
      Utils.toast('已换成这道题，讲义其他部分未改动','ok');
      if(SwapCart.has(n.dataset.swapin)) SwapCart.remove(n.dataset.swapin);
      activeQb=null; activeCtx=null;
      renderBody(root);
    });

    /* 题卡留白：左右拖动把手调整（向右增大），即时生效并持久化。
       图片题调的是「题后留白」（--q-pad），文字题调作答区（--ans-h）——
       图片高度是固定的，旧版只改 min-height，所以图片题拖了没反应。 */
    Utils.on(box,'pointerdown','.q-gap-handle',function(e,n){
      e.preventDefault(); e.stopPropagation();
      const qb=n.closest('.qblock'); if(!qb) return;
      const isFig=!!qb.querySelector('.qfig');
      const base=isFig
        ? (parseFloat(getComputedStyle(qb).getPropertyValue('--q-pad'))||0)
        : (parseFloat(getComputedStyle(qb).getPropertyValue('--ans-h'))||62);
      const max=isFig?180:220;
      const startX=e.clientX;
      const calc=ev=>Math.max(0,Math.min(max,base+(ev.clientX-startX)*1.2));
      n.setPointerCapture(e.pointerId);
      const move=function(ev){
        qb.style.setProperty(isFig?'--q-pad':'--ans-h',calc(ev)+'px');
      };
      const up=function(ev){
        n.removeEventListener('pointermove',move); n.removeEventListener('pointerup',up);
        const px=calc(ev);
        if(isFig) QPadStore.set(currentId,n.dataset.gap,px);
        else GapStore.set(currentId,n.dataset.gap,px);
        Utils.toast((isFig?'题后留白':'作答间距')+'已调整为 '+Math.round(px)+'px','ok');
        scheduleRepaginate();
      };
      n.addEventListener('pointermove',move); n.addEventListener('pointerup',up);
    });
  }

  /* ================= 单题面板：改题干 / 换一道 / 移除 =================
     触屏上没有 hover，而且手机上右侧推荐区在纸面下方，换一道要往下滑很远、
     选完还得滑回来。所以点正文里的题目直接开一张覆盖式面板：
     改文字、换题都在这里完成，关掉就回到原位，纸面不滚走。
     桌面：点题目右上角那支笔，或者双击题目。 */
  var qsMask=null, qsCtx=null, qsRoot=null;

  function qsKey(e){ if(e.key==='Escape') closeQSheet(); }
  function qsKeyWin(e){
    if(e.key!=='Escape') return;
    if(document.querySelector('.action-mask')) return;   /* 动作表在最上面时先关它 */
    e.stopPropagation(); closeQSheet();
  }

  /* 手机键盘弹起会把可视区压矮：跟着 visualViewport 把面板收到可见区里，
     文本框和底部三个主动作都不会被键盘盖住。 */
  function qsViewportSync(){
    if(!qsMask) return;
    const sheet=qsMask.querySelector('.qsheet');
    if(!sheet) return;
    const vv=window.visualViewport;
    const h=(vv&&vv.height)||window.innerHeight;
    if(isNarrow() && h<window.innerHeight-80){
      sheet.style.height=h+'px';
      sheet.style.maxHeight=h+'px';
      qsMask.style.height=h+'px';
      qsMask.style.top=((vv&&vv.offsetTop)||0)+'px';
    }else{
      sheet.style.height=''; sheet.style.maxHeight='';
      qsMask.style.height=''; qsMask.style.top='';
    }
  }
  function qsViewportBind(on){
    const vv=window.visualViewport; if(!vv) return;
    const fn=on?'addEventListener':'removeEventListener';
    vv[fn]('resize',qsViewportSync);
    vv[fn]('scroll',qsViewportSync);
  }

  function closeQSheet(){
    document.removeEventListener('keydown',qsKey);
    window.removeEventListener('keydown',qsKeyWin,true);
    qsViewportBind(false);
    document.body.classList.remove('qs-lock');
    if(qsMask&&qsMask.parentNode) qsMask.parentNode.removeChild(qsMask);
    qsMask=null; qsCtx=null; qsRoot=null;
  }

  function modNameOf(id){ const m=Seed.modules.find(x=>x.id===id); return m?m.name:id; }

  function blockOf(ctx){
    const h=Store.handout(ctx.handoutId); if(!h) return null;
    const L=(h.lectures||[]).find(x=>x.id===ctx.lectureId); if(!L) return null;
    const B=(L.blocks||[]).find(x=>x.module===ctx.moduleId); if(!B) return null;
    return {h:h,L:L,B:B};
  }

  function scrollToQ(root,qid){
    const el=root&&root.querySelector('.qblock[data-q="'+qid+'"]');
    if(el&&el.scrollIntoView) el.scrollIntoView({block:'center',behavior:'smooth'});
  }

  function openQuestionSheet(root, ctx){
    closeQSheet();
    qsCandSrc='split'; qsCandBatch=0; qsCandCache=null;
    /* 打开单题面板：强制清除悬停/锁定态，免得背后还切相似题 */
    exitPreview(root, true);
    qsCtx=Object.assign({},ctx); qsRoot=root;
    qsMask=document.createElement('div');
    qsMask.className='qsheet-mask';
    qsMask.innerHTML=''
      + '<div class="qsheet" role="dialog" aria-modal="true" aria-label="这道题">'
      + '  <div class="qsheet-h"><div class="qs-hd"><div class="qs-t" id="qsTitle">这道题</div><div class="qs-s" id="qsSub"></div></div>'
      + '  <button class="icon-btn" type="button" data-qs="close" title="关闭">'
      + '    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
      + '  </button></div>'
      + '  <div class="qsheet-b" id="qsBody"></div>'
      + '  <div class="qsheet-f"><button class="btn btn-sm btn-danger qs-remove" type="button" data-qs="remove">移除这道题</button>'
      + '  <span class="row qs-main-acts" style="gap:8px">'
      + '    <button class="btn btn-sm qs-jump" type="button" data-qs="goto-text">改题干</button>'
      + '    <button class="btn btn-sm qs-jump" type="button" data-qs="goto-cands">换题</button>'
      + '    <button class="btn btn-sm" type="button" data-qs="close">完成</button>'
      + '  </span></div>'
      + '</div>';
    document.body.appendChild(qsMask);
    document.body.classList.add('qs-lock');
    qsViewportBind(true);
    qsMask.addEventListener('click',function(e){ if(e.target===qsMask) closeQSheet(); });
    document.addEventListener('keydown',qsKey);
    window.addEventListener('keydown',qsKeyWin,true);

    /* 面板里的按钮：保存文字 / 还原 / 移除（移除点两次，避免误删） */
    Utils.on(qsMask,'click','[data-qs]',function(e,n){
      const act=n.dataset.qs;
      if(act==='close'){ closeQSheet(); return; }
      if(!qsCtx) return;
      const c=qsCtx;
      /* 手机底部常驻的三个主动作：把对应区块滚到可视区，而不是让老师自己找 */
      if(act==='goto-text'){
        const ta=qsMask.querySelector('#qsText');
        if(ta){ ta.scrollIntoView({block:'center',behavior:'smooth'}); setTimeout(function(){ ta.focus(); },180); }
        return;
      }
      if(act==='goto-cands'){
        const cd=qsMask.querySelector('#qsCands');
        if(cd) cd.scrollIntoView({block:'start',behavior:'smooth'});
        return;
      }
      if(act==='save'){
        const ta=qsMask.querySelector('#qsText');
        const val=ta?ta.value:'';
        Store.setQuestionText(c.handoutId,c.lectureId,c.moduleId,c.qid,val);
        renderBody(qsRoot);
        renderQsBody();
        scrollToQ(qsRoot,c.qid);
        Utils.toast(val.trim()?'题干已改（只改这份讲义，题库原题不动）':'已还原成原题文字','ok');
        return;
      }
      if(act==='reset'){
        Store.setQuestionText(c.handoutId,c.lectureId,c.moduleId,c.qid,'');
        renderBody(qsRoot); renderQsBody();
        Utils.toast('已还原成原题文字','ok');
        return;
      }
      if(act==='remove'){
        if(n.dataset.armed!=='1'){
          n.dataset.armed='1'; n.textContent='再点一次确认移除';
          setTimeout(function(){ if(n.isConnected){ n.dataset.armed=''; n.textContent='移除这道题'; } },2600);
          return;
        }
        /* 先留住容器：closeQSheet 会把 qsRoot 清空 */
        const host=qsRoot;
        const ok=Store.removeQuestionFromLecture(c.handoutId,c.lectureId,c.moduleId,c.qid);
        closeQSheet();
        renderBody(host);
        Utils.toast(ok?'已从这一讲移除，题库原题还在':'移除失败', ok?'ok':'err');
        return;
      }
    });

    /* 公式：输入时防抖预览，快捷按钮在光标处插入 LaTeX */
    var mathTimer=null;
    Utils.on(qsMask,'input','#qsText',function(){
      clearTimeout(mathTimer);
      mathTimer=setTimeout(previewMath,180);
    });
    Utils.on(qsMask,'mousedown','[data-math]',function(e,n){
      e.preventDefault();
      const ta=qsMask.querySelector('#qsText'); if(!ta) return;
      const a=ta.selectionStart, b=ta.selectionEnd;
      const tex=n.dataset.math, ins='$'+tex+'$';
      ta.value=ta.value.slice(0,a)+ins+ta.value.slice(b);
      ta.selectionStart=ta.selectionEnd=a+ins.length;
      ta.focus(); previewMath();
    });

    /* 候选题源切换 / 换一批 */
    Utils.on(qsMask,'click','[data-qs-tab]',function(e,n){
      qsCandSrc=n.dataset.qsTab; qsCandBatch=0;
      const q=qsCtx&&Store.question(qsCtx.qid); if(q) renderCands(q);
    });
    Utils.on(qsMask,'click','[data-qs-more]',function(e,n){
      e.stopPropagation(); qsCandBatch++;
      const q=qsCtx&&Store.question(qsCtx.qid); if(q) renderCands(q);
    });

    /* 候选里点一道 → 就地换掉，面板切到新题 */
    Utils.on(qsMask,'click','[data-qs-pick]',function(e,n){
      if(!qsCtx) return;
      if(e.target.closest('[data-zoom]')) return;      /* 点的是「看原图」 */

      const c=qsCtx, nid=n.dataset.qsPick;
      const ok=Store.swapQuestion(c.handoutId,c.lectureId,c.moduleId,c.qid,nid);
      if(!ok){ Utils.toast('换题失败','err'); return; }
      if(SwapCart.has(nid)) SwapCart.remove(nid);
      c.qid=nid;
      qsCandCache=null; qsCandBatch=0;
      renderBody(qsRoot);
      renderQsBody();
      scrollToQ(qsRoot,nid);
      Utils.toast('已换成这道题，讲义其他部分未改动','ok');
    });

    /* 面板里的原题裁图仍然可以点开放大 */
    Utils.on(qsMask,'click','[data-zoom]',function(e,n){
      e.preventDefault(); e.stopPropagation();
      Utils.modal('<div class="modal-h">原题裁图</div>'+
        '<div class="zoom-wrap"><img src="'+Utils.esc(n.dataset.zoom)+'" alt="原题"></div>'+
        '<div class="row mt20" style="justify-content:flex-end"><button class="btn" id="zoomClose2">关闭</button></div>');
      const z=document.getElementById('zoomClose2'); if(z) z.onclick=Utils.closeModal;
    });

    renderQsBody();
  }

  function renderQsBody(){
    if(!qsMask||!qsCtx) return;
    const g=blockOf(qsCtx);
    if(!g){ closeQSheet(); return; }
    const q=Store.question(qsCtx.qid);
    const body=qsMask.querySelector('#qsBody'), ti=qsMask.querySelector('#qsTitle'), su=qsMask.querySelector('#qsSub');
    if(!q){
      if(ti) ti.textContent='这道题找不到了';
      if(su) su.textContent='题库里可能已删除';
      if(body) body.innerHTML='<div class="empty small">题库里找不到这道题，可能已被删除</div>';
      return;
    }
    const idx=Store.questionsInOrder(g.B.qids.slice(0,Store.blockCount(g.B))).findIndex(q=>q.id===qsCtx.qid);
    const label=(g.B.labels&&g.B.labels[idx])||((idx%2?'练':'例')+(Math.floor(idx/2)+1));
    const p=posOf(qsCtx.qid);
    if(ti) ti.textContent='【'+label+'】'+(q.type||'');
    if(su) su.textContent='第 '+p.pos+' 题'+(p.mod?' · '+p.mod:'')+(q.src==='split'?' · 讲义真题':'');
    if(!body) return;

    const own=(g.B.texts&&g.B.texts[q.id])||'';
    const base=own||q.stem||'';
    const hasFig=!!(q.src==='split'&&q.img);

    body.innerHTML=''
      + '<div class="qs-sec">'
      + '  <div class="qs-cap">题干'+(own?'<span class="qedited">已改写</span>':'')+'</div>'
      + '  <textarea class="input qs-text" id="qsText" rows="3" placeholder="题干文字，可直接写 $x^2$ 这样的公式">'+Utils.esc(base)+'</textarea>'
      + '  <div class="qs-mathbar"><span>插入</span>'
      +    '<button type="button" data-math="x^2">平方</button>'
      +    '<button type="button" data-math="\\frac{a}{b}">分数</button>'
      +    '<button type="button" data-math="\\sqrt{x}">根号</button>'
      +    '<button type="button" data-math="\\sum_{i=1}^{n}">求和</button>'
      +    '<button type="button" data-math="\\leq">≤</button></div>'
      + '  <div class="qs-preview" id="qsPreview"></div>'
      + (hasFig?'<div class="qs-fig"><img loading="lazy" src="'+Utils.esc(q.imgSrc||q.img)+'" alt="原题裁图" data-zoom="'+Utils.esc(q.imgSrc||q.img)+'"></div>':'')
      + '  <div class="qs-note">'+(hasFig?'这道题带原题裁图，图里印着原题面；改写只改讲义里的文字，导出时排在图上。':'改的是这份讲义里的文字，题库原题不动，其他讲义不受影响。')+'</div>'
      + '  <div class="row qs-acts"><button class="btn btn-sm btn-primary" type="button" data-qs="save">保存文字</button>'
      +   (own?'<button class="btn btn-sm" type="button" data-qs="reset">还原原题文字</button>':'')
      +   '<button class="btn btn-sm btn-danger qs-remove-m" type="button" data-qs="remove">移除这道题</button>'
      + '  </div>'
      + '</div>'
      + '<div class="qs-sec"><div class="qs-cap">换一道相似的</div><div class="qs-cands" id="qsCands">正在找相似题…</div></div>';

    previewMath();
    renderCands(q);
  }

  /* 题干里的公式实时预览：纯文字就收起，有公式才排 KaTeX */
  function previewMath(){
    const box=qsMask&&qsMask.querySelector('#qsPreview');
    if(!box) return;
    const ta=qsMask.querySelector('#qsText');
    const val=ta?ta.value:'';
    if(!window.MathText || !MathText.has(val)){ box.innerHTML=''; box.className='qs-preview'; return; }
    box.className='qs-preview on';
    MathText.render(box,val);
  }

  /* 候选分题源切换：手机上一次只摆一组，6 道真题一屏基本能看完 */
  var qsCandSrc = 'split', qsCandBatch = 0, qsCandCache = null;

  async function bankSwapCandidates(q, module) {
    const name = Curriculum.module(module)?.name;
    const keywords = (q.knowledgePoints || []).concat(name).filter(Boolean).slice(0, 3);
    const [split, templates] = await Promise.all([
      Real.handoutCandidates(keywords, q.grade),
      Real.moduleQuestions(module)
    ]);
    const eligible = item => item.id !== q.id && item.stem !== q.stem;
    return {split:split.filter(eligible), gen:templates.items.filter(eligible)};
  }

  function renderCands(q){
    const box=qsMask&&qsMask.querySelector('#qsCands');
    if(!box) return;
    const gen=async function(){
      if(!box.isConnected) return;
      if(!qsCandCache){
        const module = q.module || qsCtx?.moduleId;
        if (window.Real?.teachingBankReady()) {
          try {
            const online = await bankSwapCandidates(q, module);
            if (!box.isConnected || qsCtx?.qid !== q.id) return;
            qsCandCache = online;
          } catch (error) {
            if (box.isConnected) box.textContent = error.message || '暂时无法读取候选题';
            return;
          }
        } else {
          const split=(window.SplitBank&&SplitBank.isLoaded())
            ? SplitBank.similar(q.stem||'',{n:30,exclude:q.id}) : [];
          const gen=QBank.query({module,size:60,page:1}).list.filter(item => item.id!==q.id);
          qsCandCache={split, gen};
        }
      }
      const all=qsCandCache[qsCandSrc]||[];
      const per=qsCandSrc==='split'?6:5;
      const pages=Math.max(1,Math.ceil(all.length/per));
      if(qsCandBatch>=pages) qsCandBatch=0;
      const list=all.slice(qsCandBatch*per, (qsCandBatch+1)*per);

      const tabs='<div class="qs-tabs">'
        + '<button class="qs-tab'+(qsCandSrc==='split'?' on':'')+'" type="button" data-qs-tab="split">讲义真题 <b>'+qsCandCache.split.length+'</b></button>'
        + '<button class="qs-tab'+(qsCandSrc==='gen'?' on':'')+'" type="button" data-qs-tab="gen">同模块题 <b>'+qsCandCache.gen.length+'</b></button>'
        + (pages>1?'<button class="qs-more" type="button" data-qs-more>换一批 '+(qsCandBatch+1)+'/'+pages+'</button>':'')
        + '</div>';
      if(!list.length){ box.innerHTML=tabs+'<div class="empty small">这一组没有候选题，试试另一题源</div>'; return; }
      box.innerHTML=tabs+list.map(qsPick).join('')
        +(pages>1?'<div class="qs-more-b"><button class="btn btn-sm" type="button" data-qs-more>换一批（'+(qsCandBatch+1)+'/'+pages+'）</button></div>':'');
    };
    if(!window.Real?.teachingBankReady() && window.SplitBank&&!SplitBank.isLoaded()){
      SplitBank.ensure().then(gen).catch(gen);
    }else gen();
  }

  function qsPick(q){
    const tags=[];
    if(q.type) tags.push('<span class="tag">'+Utils.esc(q.type)+'</span>');
    if(q.grade&&q.grade!=='未标注') tags.push('<span class="tag">'+Utils.esc(q.grade)+'</span>');
    if(q.src==='split'&&q.lecture) tags.push('<span class="tag" title="'+Utils.esc(q.lecture)+'">'+Utils.esc(shortTag(q.lecture))+'</span>');
    if(q.src!=='split') tags.push(Utils.diffTag(q.difficulty));
    /* 缩略图在手机上小到看不出题，改成「看原图」点开放大 */
    if(q.img) tags.push('<button class="qs-look" type="button" data-zoom="'+Utils.esc(q.imgSrc||q.img)+'">看原图</button>');
    const stem=q.stem?Utils.esc(q.stem):'图题 · 题干未识别，点「看原图」';
    return '<div class="qs-pick" data-qs-pick="'+q.id+'" role="button" tabindex="0">'
      + '<div class="reco-main"><div class="reco-q">'+stem+'</div>'
      + '<div class="reco-fields">'+tags.join('')+'</div></div>'
      + '<span class="qs-pick-go">换</span></div>';
  }

  /* 该题在讲义里的位置与模块名，如 {pos:'1.1', mod:'一元一次方程'} */
  function posOf(qid){
    const h=Store.handout(currentId);
    let pos='', mod='';
    if(h) h.lectures.forEach(function(l,li){
      l.blocks.forEach(function(b){
        const i=Store.questionsInOrder(b.qids.slice(0,Store.blockCount(b))).findIndex(q=>q.id===qid);
        if(i>=0){ pos=(li+1)+'.'+(i+1); const m=Seed.modules.find(x=>x.id===b.module); mod=m?m.name:b.module; }
      });
    });
    return {pos:pos, mod:mod};
  }
  function srcLabel(qid){
    const p=posOf(qid);
    return p.pos?('第 '+p.pos+' 题'+(p.mod?' · '+p.mod:'')):'';
  }
  function syncBasket(root){
    const b=root.querySelector('#basketBtn');
    if(!b) return;
    const n=SwapCart.count();
    b.querySelector('b').textContent=n;
    b.classList.toggle('on',n>0);
  }

  /* 右侧面板切到「相似题推荐」：讲义真题按题干相似度找（都能出原图），
     生成题按同模块补位，两组都按教学逻辑校验排序 */
  let recoRequest = 0;
  async function renderSimilar(root, qid){
    const h=Store.handout(currentId), q=Store.question(qid);
    const title=root.querySelector('#recoTitle'), sub=root.querySelector('#recoSub'), listBox=root.querySelector('#recoList');
    if(!h||!q||!listBox) return;
    const request = ++recoRequest;
    const p=posOf(qid);
    if(title) title.textContent='相似题推荐';
    let splits, gens;
    if (window.Real?.teachingBankReady()) {
      try {
        const result = await bankSwapCandidates(q, q.module || activeCtx?.moduleId);
        if (request !== recoRequest || !listBox.isConnected) return;
        splits = result.split.slice(0, 6);
        gens = result.gen.slice(0, 6);
      } catch (error) {
        if (request === recoRequest && listBox.isConnected) listBox.textContent = error.message || '暂时无法读取候选题';
        return;
      }
    } else {
      splits=(window.SplitBank&&SplitBank.isLoaded())?SplitBank.similar(q.stem,{n:6,exclude:q.id}):[];
      gens=QBank.query({module:q.module,size:12,page:1}).list.filter(x=>x.id!==qid).slice(0,6);
    }
    if(sub) sub.textContent='第 '+p.pos+' 题'+(p.mod?' · '+p.mod:'')+' · 讲义真题 '+splits.length+' 道 / 同模块生成题 '+gens.length+' 道';
    const sec=(label,n)=>`<div class="reco-cap">${label}${n?' · '+n+' 道':''}</div>`;
    listBox.innerHTML=
      (splits.length?sec('相似真题',splits.length)+splits.map(function(c){
        return cardHtml(c,{sim:true,inCart:SwapCart.has(c.id)});
      }).join(''):'')+
      (gens.length?sec('同模块生成题',gens.length)+gens.map(function(c){
        const checks=[
          {ok:c.grade===q.grade, label:'年级适配'},
          {ok:Math.abs(c.difficulty-q.difficulty)<=1, label:'难度接近'},
          {ok:!!c.tagged, label:'标签完整'}
        ];
        const pass=checks.filter(x=>x.ok).length;
        return `<div class="reco-item sim">
        <div class="reco-main">
          <div class="reco-q">${Utils.esc(c.stem)}</div>
          <div class="reco-fields">
            ${Utils.diffTag(c.difficulty)}
            <span class="tag tag-blue">${Utils.esc(c.grade)}</span>
            <span class="tag ${pass===3?'tag-green':pass===2?'tag-orange':'tag-red'}">适配 ${pass}/3</span>
          </div>
        </div>
        <div class="sim-acts">
          <button class="sim-act${SwapCart.has(c.id)?' on':''}" type="button" data-cart="${c.id}" title="${SwapCart.has(c.id)?'已在候选篮 · 点击移出':'加入候选篮'}">${Icons.icon(SwapCart.has(c.id)?'check':'cart')}</button>
          <button class="sim-act" type="button" data-swapin="${c.id}" title="用这道题直接替换">${Icons.icon('swapper')}</button>
        </div>
      </div>`;
      }).join(''):'')||'<div class="empty small">同一知识点暂无其他候选题</div>';
  }

  /* 平台给的「讲次」常常是「第1讲 · 【济南】2026秋…（学生版）」，标签里放不下，截断后放 title */
  function shortTag(v){ const t=String(v||''); return t.length>14?(t.slice(0,14)+'…'):t; }

  /* 题卡：讲义真题以原题裁图为主（OCR 文本常有乱码，不再显示），生成题才显示题干 */
  function cardHtml(q, opt){
    opt=opt||{};
    const inHandout=opt.inHandout;
    const isSplit=q.src==='split'&&q.img;
    // 讲义真题不显示"讲义真题"标签（卡片本身就是原图，标签多余）；只留必要字段。
    const tags=isSplit
      ? (q.lecture?`<span class="tag" title="${Utils.esc(q.lecture)}">${Utils.esc(shortTag(q.lecture))}</span>`:'')
      : [
          q.type?`<span class="tag ${q.type==='解答题'?'tag-amber':q.type==='填空题'?'tag-purple':'tag-blue'}">${Utils.esc(q.type)}</span>`:'',
          q.grade&&q.grade!=='未标注'?`<span class="tag">${Utils.esc(q.grade)}</span>`:'',
          Utils.diffTag(q.difficulty)
        ].filter(Boolean).join('');
    const tagsHtml=(tags||inHandout)
      ? `<div class="reco-fields">${tags}${inHandout?'<span class="tag tag-green">已加入</span>':''}</div>` : '';
    const acts=opt.sim?`<div class="sim-acts">
        <button class="sim-act${opt.inCart?' on':''}" type="button" data-cart="${q.id}" title="${opt.inCart?'已在候选篮 · 点击移出':'加入候选篮'}">${Icons.icon(opt.inCart?'check':'cart')}</button>
        <button class="sim-act" type="button" data-swapin="${q.id}" title="用这道题直接替换">${Icons.icon('swapper')}</button>
      </div>`:'';
    // 原图题：大图铺在卡片主体，题干（OCR）一律不显示。
    const main=isSplit
      ? `<div class="reco-figure"><img loading="lazy" src="${Utils.esc(q.imgSrc||q.img)}" alt="原题" data-zoom="${Utils.esc(q.imgSrc||q.img)}">${tagsHtml}</div>`
      : `<div class="reco-main"><div class="reco-q">${Utils.esc(q.stem||'（题干缺失）')}</div>${tagsHtml}</div>`;
    return `<div class="reco-item${opt.sim?' sim':''}${isSplit?' has-figure':''}"${opt.sim?'':` data-add="${q.id}"`}${q.source?` title="${Utils.esc(q.source)}"`:''}>
      ${main}
      ${acts}
    </div>`;
  }

  async function renderReco(root){
    const kw=root.querySelector('#recoKw').value.trim();
    const g=root.querySelector('#fGrade').value;
    const d=root.querySelector('#fDiff').value;
    const t=root.querySelector('#fType').value;
    const sj=root.querySelector('#fSubj').value;
    const box=root.querySelector('#recoList');
    const h=Store.handout(currentId);
    const inHandout=new Set(h?h.lectures.flatMap(l=>l.blocks.flatMap(b=>b.qids)):[]);
    const request = ++recoRequest;
    if (window.Real?.teachingBankReady()) {
      try {
        const {items, total} = await Real.publicBank({q:kw.slice(0,180), grade:g, subject:sj, type:t, difficulty:d,
          source:recoSrc==='split' ? 'teaching-handout' : 'teaching-template', size:16});
        if (request !== recoRequest || !box.isConnected) return;
        box.innerHTML=`<div class="reco-cap">${total.toLocaleString()} 道匹配</div>`+
          (items.map(q => cardHtml(q,{inHandout:inHandout.has(q.id)})).join('') ||
            '<div class="empty small">没有符合条件的题目</div>');
      } catch (error) {
        if (request === recoRequest && box.isConnected) box.textContent = error.message || '暂时无法读取题库';
      }
      return;
    }

    if(recoSrc==='split'){
      if(!window.SplitBank){ box.innerHTML='<div class="empty small">讲义真题组件未加载，请刷新页面</div>'; return; }
      if(!SplitBank.isLoaded()){
        box.innerHTML='<div class="empty small">正在读取讲义真题（1,400+ 道，每题带原图）…</div>';
        SplitBank.ensure().then(function(){
          if(!root.isConnected||recoSrc!=='split') return;
          renderReco(root);
          if(root.__syncSrcUi) root.__syncSrcUi(root);
        }).catch(function(err){ box.innerHTML='<div class="empty small">'+Utils.esc(err.message||'加载失败')+'</div>'; });
        return;
      }
      const res=SplitBank.query({kw:kw,type:t,subject:sj,grade:g,page:1,size:120});
      /* 同一批匹配里，本年级、数学的排前面——平台学科大量是「未标注」，直接按库顺序会先蹦物理题 */
      const hg=(h&&h.grade)||'';
      const rank=function(q){
        return (hg&&q.grade===hg?2:0)+(q.subject==='数学'?1:0)+(q.img?1:0);
      };
      const list=res.list.slice().sort(function(a,b){ return rank(b)-rank(a); }).slice(0,16);
      box.innerHTML=`<div class="reco-cap">讲义真题 · ${res.total} 道匹配${t?'（'+Utils.esc(t)+'）':''}</div>`+
        (list.map(function(q){ return cardHtml(q,{inHandout:inHandout.has(q.id)}); }).join('')||
        '<div class="empty small">没有匹配的真题，换个关键词或去掉筛选</div>');
      return;
    }

    const res=QBank.query({kw:kw,grade:g,type:t,diff:d?+d:0,page:1,size:16});
    box.innerHTML=`<div class="reco-cap">生成题 · ${res.total.toLocaleString()} 道匹配</div>`+
      (res.list.map(function(q){ return cardHtml(q,{inHandout:inHandout.has(q.id)}); }).join('')||
      '<div class="empty small">无匹配题目</div>');
  }
  Modules.editor={render};
})();
