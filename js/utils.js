/* ============ 通用工具 ============ */
window.Utils = (function(){
  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function uid(prefix){ return (prefix||'id')+'_'+Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
  function el(html){ const t=document.createElement('template'); t.innerHTML=html.trim(); return t.content.firstElementChild; }
  function qs(sel,root){ return (root||document).querySelector(sel); }
  function qsa(sel,root){ return Array.from((root||document).querySelectorAll(sel)); }
  function on(target,evt,sel,fn){
    target.addEventListener(evt,function(e){
      const m=e.target.closest(sel);
      if(m && target.contains(m)) fn.call(m,e,m);
    });
  }
  function toast(msg,type){
    const wrap=document.getElementById('toastWrap');
    /* 读屏适配：容器是 polite 活区（普通提示顺着读），失败类冒到 assertive。
       函数签名与调用方保持不变，只补 role/aria-live。 */
    if(wrap){
      if(!wrap.getAttribute('role')) wrap.setAttribute('role','status');
      if(!wrap.getAttribute('aria-live')) wrap.setAttribute('aria-live','polite');
    }
    const isErr = type==='err' || type==='error';
    /* 普通提示靠容器的 polite 活区播报，不再套一层 role，免得读两遍 */
    const t=el(`<div class="toast ${type||''}"${isErr?' role="alert" aria-live="assertive"':''}>${esc(msg)}</div>`);
    wrap.appendChild(t);
    setTimeout(()=>{ t.style.opacity='0'; t.style.transform='translateX(16px)'; t.style.transition='.25s'; setTimeout(()=>t.remove(),260); }, 2600);
  }
  let modalBound=false;
  function modal(html){
    const mask=document.getElementById('modalMask');
    const box=document.getElementById('modal');
    box.innerHTML=html;
    mask.hidden=false;
    /* Esc 或点遮罩关闭：只绑一次，避免每次开窗叠加监听 */
    if(!modalBound){
      modalBound=true;
      mask.addEventListener('click',e=>{ if(e.target===mask) closeModal(); });
      document.addEventListener('keydown',e=>{
        if(e.key!=='Escape') return;
        const m=document.getElementById('modalMask');
        if(m&&!m.hidden) closeModal();
      });
    }
    return box;
  }
  function closeModal(){
    document.getElementById('modalMask').hidden=true;
    /* 焦点交还给打开弹窗的那个按钮（A11y 未加载时静默跳过） */
    if(window.A11y && A11y.releaseFocus) A11y.releaseFocus();
  }
  function fmtDate(ts){
    const d=new Date(ts);
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  }
  function diffText(level){ return ['','基础','较易','中等','较难','困难'][level]||'中等'; }
  function diffTag(level){
    const cls=[,'tag-green','tag-green','tag-blue','tag-orange','tag-red'][level]||'tag-blue';
    return `<span class="tag ${cls}">${diffText(level)}</span>`;
  }
  function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }
  /* 讲义状态：沿用线上状态机标签 */
  function statusLabel(s){
    const map=(window.Seed&&Seed.statusLabels)||{};
    return map[s]||s;
  }
  function statusTag(s){
    const cls={draft:'tag-orange',review:'tag-blue',published:'tag-green','library-reused':'tag-blue',superseded:''}[s]||'';
    return `<span class="tag ${cls}">${statusLabel(s)}</span>`;
  }
  return {esc,uid,el,qs,qsa,on,toast,modal,closeModal,fmtDate,diffText,diffTag,sleep,statusLabel,statusTag};
})();
