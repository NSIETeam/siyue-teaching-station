/* ============ 换题候选篮 + 换题预览 ============
   讲义编辑里悬停题目 → 右侧相似题：
     · 购物车图标 = 加入候选篮（可多道，反复比较）
     · 交换图标   = 直接用这道题替换
   候选篮攒好后点「候选篮 n」→ 右侧抽屉展开换题预览，逐道比对，最后决定用哪一道。
   原来独立的「换题中心」页面已并入这里，不再单独占页面。
*/
window.SwapCart = (function(){
  let items=[];                       /* [{qid, ctx:{handoutId,lectureId,moduleId,qid}, srcLabel}] */

  function has(qid){ return items.some(x=>x.qid===qid); }
  function count(){ return items.length; }
  function all(){ return items.slice(); }
  function add(q, ctx, label){
    if(!q||has(q.id)) return false;
    items.push({qid:q.id, ctx:Object.assign({},ctx), srcLabel:label||''});
    return true;
  }
  function remove(qid){
    const n=items.length;
    items=items.filter(x=>x.qid!==qid);
    return items.length!==n;
  }
  function clear(){ items=[]; }

  return {add,remove,clear,has,count,all};
})();

window.SwapDrawer = (function(){
  let mask=null, done=null, returnFocus=null;

  function escClose(e){ if(e.key==='Escape') close(); }

  function close(){
    document.removeEventListener('keydown',escClose);
    if(mask&&mask.parentNode) mask.parentNode.removeChild(mask);
    mask=null;
    const basket=document.getElementById('basketBtn');
    if(basket){
      basket.classList.toggle('on',SwapCart.count()>0);
      basket.querySelector('b').textContent=SwapCart.count();
    }
    const focus=returnFocus;
    returnFocus=null;
    if(focus?.isConnected) requestAnimationFrame(()=>{ if(!mask && focus.isConnected) focus.focus({preventScroll:true}); });
  }

  function openBasket(onDone){
    if(!SwapCart.count()){ Utils.toast('候选篮还是空的','err'); return; }
    done=onDone||null;
    if(mask) close();
    returnFocus=document.activeElement;
    mask=document.createElement('div');
    mask.className='drawer-mask'+(sheetEl?' swap-filter-mask':'');
    mask.innerHTML=''
      + '<div class="drawer" role="dialog" aria-modal="true" aria-label="换题预览">'
      + '  <div class="drawer-h"><div><div class="t">换题预览</div><div class="s" id="swapSub"></div></div>'
      + '  <button class="icon-btn" id="swapClose" type="button" title="关闭" aria-label="关闭换题预览">'
      + '    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
      + '  </button></div>'
      + '  <div class="drawer-b" id="swapBody"></div>'
      + '  <div class="drawer-f"><span class="small muted" id="swapCnt"></span>'
      + '    <span class="row" style="gap:8px"><button class="btn btn-sm" id="swapClear" type="button">清空</button>'
      + '    <button class="btn btn-sm" id="swapDone" type="button">收起</button></span></div>'
      + '</div>';
    document.body.appendChild(mask);
    mask.addEventListener('click',function(e){ if(e.target===mask) close(); });
    mask.querySelector('#swapClose').onclick=close;
    mask.querySelector('#swapDone').onclick=close;
    mask.querySelector('#swapClear').onclick=function(){
      SwapCart.clear(); renderBody(); Utils.toast('候选篮已清空');
    };
    document.addEventListener('keydown',escClose);

    /* 点「用它替换」→ 用该候选换掉它对应的那道原题 */
    Utils.on(mask.querySelector('#swapBody'),'click','[data-pick]',function(e,n){
      const it=SwapCart.all().find(x=>x.qid===n.dataset.pick);
      if(!it) return;
      const handout=Store.handout(it.ctx.handoutId);
      if(handout?.lectures.some(lecture=>lecture.blocks.some(block=>(block.qids||[]).includes(it.qid)))){
        Utils.toast('这道题已在讲义中使用，请换一题','err'); return;
      }
      const ok=Store.swapQuestion(it.ctx.handoutId,it.ctx.lectureId,it.ctx.moduleId,it.ctx.qid,it.qid);
      if(!ok){ Utils.toast('换题失败','err'); return; }
      SwapCart.remove(it.qid);
      Utils.toast('已换成这道题，讲义其他部分未改动','ok');
      close();
      if(done) done(it.qid);
    });

    Utils.on(mask.querySelector('#swapBody'),'click','[data-drop]',function(e,n){
      SwapCart.remove(n.dataset.drop);
      if(!SwapCart.count()){ close(); if(done) done(null); return; }
      renderBody();
    });

    renderBody();
    if(!window.A11y?.ready()) mask.querySelector('#swapClose').focus();
  }

  function renderBody(){
    if(!mask) return;
    const body=mask.querySelector('#swapBody');
    const sub=mask.querySelector('#swapSub');
    const cnt=mask.querySelector('#swapCnt');
    const items=SwapCart.all();
    sub.textContent='已选 '+items.length+' 道候选 · 逐道比对后决定用哪一道';
    cnt.textContent='候选篮 '+items.length+' 道';

    body.innerHTML=items.map(function(it){
      const c=Store.question(it.qid);
      if(!c) return '';
      return '<div class="pick">'
        + '<div class="pick-src">'+(it.srcLabel?Utils.esc(it.srcLabel)+' → 替换为':'替换为')+'</div>'
        + '<div class="pick-stem">'+Utils.esc(c.stem)+'</div>'
        + '<div class="cand-tags" style="margin-top:9px">'
        +   Utils.diffTag(c.difficulty)
        +   '<span class="tag tag-blue">'+Utils.esc(c.grade)+'</span>'
        +   '<span class="tag">'+Utils.esc(c.region)+'</span>'
        +   (c.knowledgePoints||[]).slice(0,2).map(k=>'<span class="tag tag-purple">'+Utils.esc(k)+'</span>').join('')
        + '</div>'
        + '<div class="pick-acts">'
        +   '<button class="btn btn-sm" type="button" data-drop="'+Utils.esc(c.id)+'" aria-label="移除候选题">移除</button>'
        +   '<button class="btn btn-sm btn-primary" type="button" data-pick="'+Utils.esc(c.id)+'" aria-label="用它替换">用它替换</button>'
        + '</div>'
        + '</div>';
    }).join('')||'<div class="empty small">候选篮是空的：把鼠标移到讲义里的题目上，在右侧相似题点购物车图标即可加入。</div>';
  }

  /* ---- 手机底部抽屉：把一个既有容器临时变成底部面板 ----
     讲义编辑的 .reco-panel 在 ≤820px 默认隐藏（原来排在纸面之后 2.8 万像素处），
     点顶栏「换题」时把它交给这里：容器留在原 DOM 位置，只加 .as-sheet 类，
     固定定位与过渡全在 CSS 里；因此 renderReco() 的筛选/题源/卡片事件不用重绑。
     关闭方式沿用同一套语言：点遮罩 / Esc / 关闭按钮 / 向下拖顶部把手。
     关闭后恢复打开前的滚动位置。 */
  let sheetEl=null, sheetMask=null, sheetY=0, sheetFocus=null;

  function sheetClose(){
    if(!sheetEl) return;
    const el=sheetEl, mask=sheetMask;
    sheetEl=null; sheetMask=null;
    window.removeEventListener('keydown',sheetKeyFn,true);
    el.classList.remove('on');
    el.style.transform=''; el.style.transition='';
    el.removeAttribute('role'); el.removeAttribute('aria-modal'); el.removeAttribute('aria-label');
    if(mask){
      mask.classList.remove('on');
      setTimeout(function(){ if(mask.parentNode) mask.parentNode.removeChild(mask); },220);
    }
    /* 滑出结束后再把容器还回普通状态（手机上它是 display:none）；期间若又打开同一容器则跳过 */
    setTimeout(function(){ if(el===sheetEl) return; el.classList.remove('as-sheet'); el.__sheetBound=false; },260);
    document.body.classList.remove('sheet-lock');
    document.documentElement.classList.remove('sheet-lock');
    try{ window.scrollTo(0, sheetY); }catch(e){}
    if(sheetFocus?.isConnected) sheetFocus.focus({preventScroll:true});
    sheetFocus=null;
  }

  function sheetKeyFn(e){
    // 顶层的候选篮、原图或动作面板自行管理键盘。
    if(mask || document.querySelector('.action-mask, #modalMask:not([hidden]), .qsheet-mask')) return;
    if(e.key==='Escape'){
      e.stopPropagation(); sheetClose();
    }else if(e.key==='Tab'){
      const items=Array.from(sheetEl.querySelectorAll('button:not(:disabled),summary,input:not(:disabled),select:not(:disabled)'))
        .filter(el=>el.getClientRects().length && getComputedStyle(el).visibility==='visible');
      if(!items.length) return;
      const active=document.activeElement;
      const edge=e.shiftKey?items[0]:items[items.length-1];
      if(!items.includes(active) || active===edge){
        e.preventDefault(); (e.shiftKey?items[items.length-1]:items[0]).focus();
      }
    }
  }

  function openSheet(el, opt){
    opt=opt||{};
    if(!el) return false;
    sheetClose();
    sheetY=(window.pageYOffset||window.scrollY||0);
    sheetEl=el;
    sheetFocus=document.activeElement;
    sheetMask=document.createElement('div');
    sheetMask.className='sheet-mask';
    document.body.appendChild(sheetMask);
    sheetMask.addEventListener('click',function(e){ if(e.target===sheetMask) sheetClose(); });

    el.classList.add('as-sheet');
    el.setAttribute('role','dialog');
    el.setAttribute('aria-modal','true');
    el.setAttribute('aria-label', opt.label||'换题');
    /* 锁页面滚动：拖抽屉里的列表时纸面不该跟着动 */
    document.body.classList.add('sheet-lock');
    document.documentElement.classList.add('sheet-lock');
    /* 下一帧再加 .on，让 transform 过渡真正跑起来 */
    requestAnimationFrame(function(){ requestAnimationFrame(function(){
      if(sheetEl!==el) return;
      el.classList.add('on'); sheetMask.classList.add('on');
      if(!el.contains(document.activeElement)) el.querySelector('[data-sheet-close]')?.focus({preventScroll:true});
    }); });

    /* window 的捕获阶段：annotate.js 在 document 捕获阶段也听 Esc，别被它先吃掉 */
    window.addEventListener('keydown',sheetKeyFn,true);

    if(!el.__sheetBound){
      el.__sheetBound=true;
      el.querySelectorAll('[data-sheet-close]').forEach(function(b){ b.addEventListener('click',sheetClose); });
      /* 顶部把手 / 头部：按住往下拖是关闭，拖不到 90px 就弹回 */
      const grab=el.querySelector('.sheet-grab')||el.querySelector('.card-head');
      let drag=null;
      if(grab){
        grab.addEventListener('pointerdown',function(e){
          if(e.target.closest('button,a,input,select')) return;
          drag={y:e.clientY,dy:0};
          el.style.transition='none';
          try{ grab.setPointerCapture(e.pointerId); }catch(err){}
        });
        grab.addEventListener('pointermove',function(e){
          if(!drag) return;
          drag.dy=Math.max(0,e.clientY-drag.y);
          el.style.transform='translateY('+drag.dy+'px)';
        });
        const up=function(){
          if(!drag) return;
          const dy=drag.dy; drag=null;
          el.style.transition='';
          if(dy>90){ el.style.transform=''; sheetClose(); }
          else { el.style.transform=''; }
        };
        grab.addEventListener('pointerup',up);
        grab.addEventListener('pointercancel',up);
      }
    }
    if(opt.onOpen) opt.onOpen(el);
    return true;
  }

  return {openBasket, close, openSheet, closeSheet: sheetClose};
})();
