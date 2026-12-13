/* ============ 状态管理 + 持久化 ============ */
window.Store = (function(){
  /* v3：预置讲义改成每模块 6 题（思跃体例），换 key 让老浏览器里的旧数据不再挡着 */
  const KEY='teach_research_proto_v3';
  let state = load();

  function load(){
    try{
      const raw = localStorage.getItem(KEY);
      if(raw) return JSON.parse(raw);
    }catch(e){}
    return fresh();
  }
  function fresh(){
    const handouts = JSON.parse(JSON.stringify(Seed.handouts));
    /* 预置讲义只有两三道示例题，看起来「内容太少」。这里用题库引擎把每个模块补到 6 道
       （3 例 + 3 练），新组出来的讲义本来就是 6 道，两边看起来一致。 */
    if (window.QBank) {
      handouts.forEach(function (h) {
        (h.lectures || []).forEach(function (L) {
          (L.blocks || []).forEach(function (b) {
            const extra = QBank.pool(b.module, 6).map(function (q) { return q.id; });
            const seen = {};
            b.qids = b.qids.concat(extra).filter(function (id) {
              if (seen[id]) return false; seen[id] = 1; return true;
            }).slice(0, 6);
          });
        });
      });
    }
    return {
      questions: JSON.parse(JSON.stringify(Seed.questions)),
      handouts: handouts,
      settings: JSON.parse(JSON.stringify(Seed.config)),
      tagging: { runs:[], lastRun:null, doneIds:[] }
    };
  }
  /* hydrate 期间不触发回推，否则「拉下来」会立刻变成「推上去」 */
  let quiet=false;
  function save(){
    try{ localStorage.setItem(KEY, JSON.stringify(state)); }catch(e){}
    if(!quiet && window.DraftSync) window.DraftSync.touch();
  }

  /* 服务端那份工作区落到本地：讲义/设置整份替换，用户加的题按 id 合并 */
  function hydrate(p){
    if(!p || typeof p!=='object') return false;
    quiet=true;
    try{
      if(Array.isArray(p.handouts)) state.handouts=p.handouts;
      if(p.settings && typeof p.settings==='object') state.settings=p.settings;
      if(Array.isArray(p.extra)){
        const byId={};
        state.questions.forEach(function(q){ byId[q.id]=q; });
        p.extra.forEach(function(q){
          if(!q||!q.id) return;
          if(byId[q.id]) Object.assign(byId[q.id],q);
          else { state.questions.push(q); byId[q.id]=q; }
        });
      }
      if(p.tagging && typeof p.tagging==='object') state.tagging=p.tagging;
      save();
    }finally{ quiet=false; }
    return true;
  }
  function get(){ return state; }
  /* localStorage 里有没有存过稿子：第一次接服务端时要靠它判断「以本机为准」还是「拉服务端」 */
  function hasLocal(){ try{ return !!localStorage.getItem(KEY); }catch(e){ return false; } }

  /* ---- 题目 ---- */
  function questions(filter){
    let q = state.questions;
    if(filter){
      if(filter.owner) q=q.filter(x=>x.owner===filter.owner);
      if(filter.module) q=q.filter(x=>x.module===filter.module);
      if(filter.grade) q=q.filter(x=>x.grade===filter.grade);
      if(filter.tagged===true) q=q.filter(x=>x.tagged);
      if(filter.tagged===false) q=q.filter(x=>!x.tagged);
      if(filter.kw){ const k=filter.kw.toLowerCase(); q=q.filter(x=>x.stem.toLowerCase().includes(k)||x.id.toLowerCase().includes(k)||(x.knowledgePoints||[]).join(' ').toLowerCase().includes(k)); }
    }
    return q;
  }
  function question(id){
    const q=state.questions.find(x=>x.id===id);
    if(q) return q;
    // 讲义里引用的题目可能来自公共题库（12 万条按需生成）或讲义真题（s 开头），
    // 本地没有就回落到对应的题源
    if (window.SplitBank && /^s\d+$/.test(String(id))) return SplitBank.get(id);
    return (window.QBank && QBank.get(id)) || null;
  }
  function compareQuestionDifficulty(a, b) {
    return (Number(a.difficulty) || 3) - (Number(b.difficulty) || 3);
  }
  function questionsInOrder(ids) {
    return ids.map(question).filter(Boolean).sort(compareQuestionDifficulty);
  }
  const bankModules = new Map();

  async function prepareModuleQuestions(ids) {
    if (!window.Real?.teachingBankReady()) return;
    const modules = [...new Set(ids.filter(id => id && !id.startsWith('@')))];
    for (let offset = 0; offset < modules.length; offset += 4) {
      await Promise.all(modules.slice(offset, offset + 4).map(module => {
        if (!bankModules.has(module)) {
          bankModules.set(module, Real.moduleQuestions(module).then(
            data => bankModules.set(module, data.items),
            () => bankModules.delete(module)
          ));
        }
        return bankModules.get(module);
      }));
    }
  }

  /* 大纲补题和自动巩固共用题池，排除讲义内及本轮已选题目。 */
  function moreQuestions(handout, lecture, block, need, extra) {
    const used = new Set(extra || []);
    const usedText = new Set();
    const textOf = item => String(item?.stem || '').replace(/\s+/g, '');
    for (const id of used) {
      const text = textOf(question(id));
      if (text) usedText.add(text);
    }
    for (const item of handout.lectures || []) {
      for (const section of item.blocks || []) {
        for (const id of section.qids || []) {
          used.add(id);
          const text = textOf(question(id));
          if (text) usedText.add(text);
        }
      }
    }
    const modules = block.module && !String(block.module).startsWith('@')
      ? [block.module]
      : [...new Set((lecture.blocks || []).map(item => item.module)
        .filter(id => id && !String(id).startsWith('@')))];
    const candidates = [];
    for (const module of modules) {
      if (!window.QBank) break;
      const firstPage = bankModules.get(module);
      const size = Array.isArray(firstPage) ? 100 : Math.max(need * 10, 200);
      for (let page = 1; page <= 6 && candidates.length < need; page++) {
        const list = page === 1 && Array.isArray(firstPage)
          ? firstPage
          : QBank.query({module, size, page})?.list || [];
        for (const question of list) {
          const text = textOf(question);
          if (used.has(question.id) || (text && usedText.has(text))) continue;
          candidates.push(question);
          used.add(question.id);
          if (text) usedText.add(text);
        }
        if (list.length < size) break;
      }
    }
    const section = String(block.sec || '');
    if (/练习|习题/.test(section)) candidates.sort(compareQuestionDifficulty);
    if (/巩固/.test(section)) candidates.sort((a, b) => compareQuestionDifficulty(b, a));
    return candidates.slice(0, need);
  }

  function consolidationQuestions(handout) {
    const selected = {};
    const used = [];
    for (const lecture of handout.lectures || []) {
      if ((lecture.blocks || []).some(block => block.sec)) continue;
      if (!(lecture.blocks || []).some(block => blockCount(block) > 0)) continue;
      const questions = moreQuestions(handout, lecture, {module: '@auto', sec: '巩固题'}, 2, used);
      questions.sort(compareQuestionDifficulty);
      selected[lecture.id] = questions;
      used.push(...questions.map(question => question.id));
    }
    return selected;
  }

  function addQuestion(q){ q.id=q.id||Utils.uid('q'); state.questions.unshift(q); save(); return q; }
  function updateQuestion(id,patch){
    const q=question(id); if(!q)return null; Object.assign(q,patch); save(); return q;
  }
  function moveToPublic(id){ return updateQuestion(id,{owner:'public'}); }
  function applyTags(id,knowledgePoints,difficulty){
    return updateQuestion(id,{knowledgePoints,difficulty,tagged:true});
  }

  /* An explicitly opened cloud draft is a detached editor document.
     Store.get()/hydrate() and the legacy sync never see it. */
  let activeDraft = null;
  function beginDraft(document, touch){ activeDraft={document,touch}; }
  function endDraft(){ activeDraft=null; }
  function draft(id){ return activeDraft?.document.id===id ? activeDraft.document : null; }
  function saveHandout(h){ if(activeDraft?.document===h) activeDraft.touch(); else save(); }

  /* ---- 讲义 ---- */
  function handouts(){ return activeDraft ? [activeDraft.document] : state.handouts; }
  function handout(id){ return activeDraft ? draft(id) : state.handouts.find(x=>x.id===id); }
  function addHandout(h){ h.id=h.id||Utils.uid('h'); h.createdAt=Date.now(); state.handouts.unshift(h); save(); return h; }
  function updateHandout(id,patch){ const h=handout(id); if(!h)return null; Object.assign(h,patch); saveHandout(h); return h; }
  function deleteHandout(id){ if(activeDraft) return; state.handouts=state.handouts.filter(x=>x.id!==id); save(); }
  // 换题：仅替换某讲义中某块的题目，不改其他结构
  function swapQuestion(handoutId, lectureId, moduleId, oldQid, newQid){
    const h=handout(handoutId); if(!h)return false;
    const L=h.lectures.find(x=>x.id===lectureId); if(!L)return false;
    const B=L.blocks.find(x=>x.module===moduleId); if(!B)return false;
    const i=B.qids.indexOf(oldQid); if(i<0)return false;
    B.qids[i]=newQid;
    /* 换掉的题如果改写过文字，那条改写跟着旧题一起扔掉，别串到新题上 */
    if(B.texts && B.texts[oldQid]!==undefined){ delete B.texts[oldQid]; if(!Object.keys(B.texts).length) delete B.texts; }
    saveHandout(h); return true;
  }

  /* 讲义里的题干改写：只改这一份讲义，不动题库原题（原题还被别的讲义引用） */
  function setQuestionText(handoutId, lectureId, moduleId, qid, text){
    const h=handout(handoutId); if(!h)return false;
    const L=h.lectures.find(x=>x.id===lectureId); if(!L)return false;
    const B=L.blocks.find(x=>x.module===moduleId); if(!B)return false;
    if(!B.qids.includes(qid)) return false;
    const t=String(text==null?'':text).replace(/\r\n/g,'\n').trim();
    if(t){ if(!B.texts) B.texts={}; B.texts[qid]=t; }
    else if(B.texts){ delete B.texts[qid]; if(!Object.keys(B.texts).length) delete B.texts; }
    saveHandout(h); return true;
  }
  function questionText(handoutId, lectureId, moduleId, qid){
    const h=handout(handoutId); if(!h)return '';
    const L=h.lectures.find(x=>x.id===lectureId); if(!L)return '';
    const B=L.blocks.find(x=>x.module===moduleId); if(!B||!B.texts) return '';
    return B.texts[qid]||'';
  }

  /* ---- 讲义大纲：每块排几道 / 讲次与块的位置 ----
     「排几道」存成 block.show（数字）。不写这个字段就是全排——组讲义时留下的
     qids 一条不动，老师把题量调小再调回来，题不会丢。 */
  function blockCount(b){
    if(!b) return 0;
    const all=(b.qids||[]).length;
    if(b.show===null||b.show===undefined||b.show==='') return all;
    const n=Math.round(Number(b.show));
    if(!isFinite(n)) return all;
    return Math.max(0, Math.min(all, n));
  }
  function setBlockCount(handoutId,lectureId,bi,n){
    const h=handout(handoutId); if(!h) return false;
    const L=(h.lectures||[]).find(function(x){ return x.id===lectureId; }); if(!L) return false;
    const B=(L.blocks||[])[bi]; if(!B) return false;
    const all=(B.qids||[]).length;
    const v=Math.max(0,Math.min(all,Math.round(Number(n))||0));
    /* 等于全部就把字段删掉，别在数据里留下冗余的 show */
    if(v===all) delete B.show; else B.show=v;
    saveHandout(h); return true;
  }
  /* 大纲里点 + 想多排一道，但这一块的题池已经排满：从题库补题进来。
     题量本身没有上限，只是「块里还没这道题」而已。
     bi 是块下标（同一模块在一讲里可能有多块，按 module 找会找错块）；
     题号按「例/练交替」的既有规律接一个，不会和前面的重号。 */
  function appendQuestion(handoutId,lectureId,bi,qid){
    const h=handout(handoutId); if(!h) return false;
    const L=(h.lectures||[]).find(function(x){ return x.id===lectureId; }); if(!L) return false;
    const B=(L.blocks||[])[bi]; if(!B||!qid) return false;
    if(B.qids.indexOf(qid)>=0) return false;
    const before=B.qids.length;
    B.qids.push(qid);
    if(Array.isArray(B.labels)){
      const m=/^(例|练)(\d+)$/.exec(String(B.labels[B.labels.length-1]||''));
      if(m) B.labels.push(m[1]==='例'?'练'+m[2]:'例'+(Number(m[2])+1));
    }
    /* 原本全排的块补完继续全排；砍过题的块，补进来的题落在「已排」的尾巴上 */
    if(B.show!=null) B.show=Math.max(Number(B.show)||0,before+1);
    saveHandout(h); return true;
  }
  /* 讲次换位 / 增删之后重编「第N讲」。
     标题里写着号的是组讲义时编的，位置一变就得跟着改，否则纸面会出现
     「第2讲 / 第3讲 / 第1讲」这种倒序；没写号的（老师自己改过的标题）不动。 */
  function renumberLectures(arr){
    (arr||[]).forEach(function(L,i){
      const t=String(L.title||'');
      if(/^第\s*\d+\s*讲/.test(t)) L.title=t.replace(/^第\s*\d+\s*讲/, '第'+(i+1)+'讲');
    });
  }
  /* 讲次排序：from 是原下标，to 是「放下之后的新下标」，语义同 Array.splice */
  function moveLecture(handoutId,from,to){
    const h=handout(handoutId); if(!h) return false;
    const arr=h.lectures||[]; if(from<0||from>=arr.length) return false;
    to=Math.max(0,Math.min(arr.length-1,to));
    if(from===to) return false;
    const x=arr.splice(from,1)[0]; arr.splice(to,0,x);
    renumberLectures(arr);
    saveHandout(h); return true;
  }
  /* 新增一讲（大纲里随时加）：at 是插入位置，缺省追加在末尾。
     spec.blocks 可以带完整的块结构（含 qids/labels）；不传就是空讲，
     后续再往这一讲里加模块块（addBlock）。返回新讲与其下标。 */
  function addLecture(handoutId, at, spec){
    const h=handout(handoutId); if(!h) return null;
    const arr=(h.lectures||(h.lectures=[]));
    const n=(at==null)?arr.length:Math.round(Number(at));
    const idx=Math.max(0,Math.min(arr.length,isFinite(n)?n:arr.length));
    const L={
      id:Utils.uid('l'),
      title:String((spec&&spec.title)||'').trim(),
      blocks:JSON.parse(JSON.stringify((spec&&spec.blocks)||[]))
    };
    arr.splice(idx,0,L);
    renumberLectures(arr);
    saveHandout(h);
    return {index:idx, lecture:L};
  }
  /* 往某一讲里加一块（模块 / 讲末练习题）：at 缺省追加到这一讲末尾。
     空讲没有块就没有 −/+ 可点，加块是它唯一的入口。 */
  function addBlock(handoutId, lectureId, at, block){
    const h=handout(handoutId); if(!h) return null;
    const L=(h.lectures||[]).find(function(x){ return x.id===lectureId; }); if(!L) return null;
    if(!block||!block.module) return null;
    const arr=(L.blocks||(L.blocks=[]));
    const nb={module:block.module};
    if(block.sec) nb.sec=block.sec;
    nb.qids=(block.qids||[]).slice();
    if(Array.isArray(block.labels)&&block.labels.length) nb.labels=block.labels.slice();
    if(block.qsrc) nb.qsrc=JSON.parse(JSON.stringify(block.qsrc));
    if(block.src) nb.src=block.src;
    const n=(at==null)?arr.length:Math.round(Number(at));
    const idx=Math.max(0,Math.min(arr.length,isFinite(n)?n:arr.length));
    arr.splice(idx,0,nb);
    saveHandout(h);
    return nb;
  }
  /* 删除一讲：整讲移除，后面的讲次自动前移并重编号。
     这一讲上改过的标题 / 模块头 / 拖动位置一并作废，别留给下一讲串味。 */
  function removeLecture(handoutId, at){
    const h=handout(handoutId); if(!h) return false;
    const arr=h.lectures||[];
    const idx=Math.round(Number(at));
    if(!isFinite(idx)||idx<0||idx>=arr.length) return false;
    const L=arr[idx];
    arr.splice(idx,1);
    renumberLectures(arr);
    ['pageTexts','pagePos'].forEach(function(field){
      const m=h[field]; if(!m) return;
      Object.keys(m).forEach(function(k){ if(k.indexOf('lec.'+L.id+'.')===0) delete m[k]; });
      if(!Object.keys(m).length) delete h[field];
    });
    saveHandout(h); return true;
  }
  /* 同一讲里换块的位置（模块顺序 = 纸面顺序，模块编号也跟着重排） */
  function moveBlock(handoutId,lectureId,from,to){
    const h=handout(handoutId); if(!h) return false;
    const L=(h.lectures||[]).find(function(x){ return x.id===lectureId; }); if(!L) return false;
    const arr=L.blocks||[]; if(from<0||from>=arr.length) return false;
    to=Math.max(0,Math.min(arr.length-1,to));
    if(from===to) return false;
    const x=arr.splice(from,1)[0]; arr.splice(to,0,x);
    saveHandout(h); return true;
  }
  /* 一份讲义实际会印多少题——所有统计都走它，别各写一遍 reduce */
  function handoutCount(h){
    return ((h&&h.lectures)||[]).reduce(function(a,l){
      return a+((l.blocks||[]).reduce(function(b,bl){ return b+blockCount(bl); },0));
    },0);
  }

  /* 从这一讲里移除一道题：qids / labels / texts 同步删，编号不留空洞 */
  function removeQuestionFromLecture(handoutId, lectureId, moduleId, qid){
    const h=handout(handoutId); if(!h)return false;
    const L=h.lectures.find(x=>x.id===lectureId); if(!L)return false;
    const B=L.blocks.find(x=>x.module===moduleId); if(!B)return false;
    const i=B.qids.indexOf(qid); if(i<0)return false;
    B.qids.splice(i,1);
    if(Array.isArray(B.labels)) B.labels.splice(i,1);
    if(B.texts && B.texts[qid]!==undefined){ delete B.texts[qid]; if(!Object.keys(B.texts).length) delete B.texts; }
    /* 删的题在「已排」区间内还是区间外，排出来的道数都不变，show 原样留着；
       只有题池缩到比 show 还短时才跟着收，别越界 */
    if(B.show!=null && B.show>B.qids.length) B.show=B.qids.length;
    saveHandout(h); return true;
  }
  function addQuestionToLecture(handoutId,lectureId,moduleId,qid){
    const h=handout(handoutId); if(!h)return false;
    const L=h.lectures.find(x=>x.id===lectureId); if(!L)return false;
    let B=L.blocks.find(x=>x.module===moduleId);
    if(!B){ B={module:moduleId,qids:[]}; L.blocks.push(B); }
    if(!B.qids.includes(qid)){
      B.qids.push(qid);
      /* 大纲砍过题量的块：新加的题要能看见，就把 show 一起抬一格
         （原本藏着的几道仍然藏着，不会被顺带翻出来） */
      if(B.show!=null && B.show<B.qids.length-1) B.show+=1;
      saveHandout(h);
    }
    return true;
  }

  /* ---- 打标 ---- */
  function addTaggingRun(run){ state.tagging.runs.unshift(run); state.tagging.lastRun=run; save(); }
  /* 生成题按需生成、不落库，打标只能记题号；这个集合是 QBank 判定 tagged 的唯一来源 */
  function taggedDone(){ return (state.tagging.doneIds || (state.tagging.doneIds=[])); }
  function markTagged(ids){
    const set=new Set(taggedDone());
    (Array.isArray(ids)?ids:[ids]).forEach(function(id){ if(id) set.add(String(id)); });
    state.tagging.doneIds=[...set]; save(); return state.tagging.doneIds.length;
  }
  /* 批量写入一次落盘，避免几千道逐条 save 卡住界面 */
  function markTaggedBatch(ids){
    const set=new Set(taggedDone());
    ids.forEach(function(id){ if(id) set.add(String(id)); });
    state.tagging.doneIds=[...set]; save(); return state.tagging.doneIds.length;
  }
  function isTaggedDone(id){ return taggedDone().indexOf(String(id))>=0; }

  /* 真题（拆分题库）不落 localStorage，但人工复核要能改它的标签：
     覆盖值按题号记一份，split.js 规范化时优先读这里 */
  function splitTagMap(){ return (state.tagging.splitTags || (state.tagging.splitTags = {})); }
  function splitTag(id){ return splitTagMap()[String(id)] || null; }
  function setSplitTag(id, kps, difficulty){
    const m = splitTagMap();
    m[String(id)] = { kps: (kps || []).slice(0, 4), difficulty: difficulty || 3, at: Date.now() };
    save(); return true;
  }
  function splitTagCount(){ return Object.keys(splitTagMap()).length; }

  /* 早期上传题带着知识点却标成「未打标」（那时候打标还要人点一下）。
     现在打标是全量自动的，历史数据按同一口径补齐一次。 */
  function migrateTags(){
    let changed = false;
    (state.questions || []).forEach(function (q) {
      if (q && !q.tagged && (q.knowledgePoints || []).length) { q.tagged = true; changed = true; }
    });
    if (changed) save();
    return changed;
  }

  /* ---- 页面元素文字改写（讲义封面/简介/讲次标题等，带 Word 式排版） ----
     键是元素在讲义里的稳定标识（如 cover.title / intro / lec.<id>.title）。
     存 HTML 片段，预览直接 innerHTML，导出层读同一份转成纯文本/富文本。 */
  function pageTexts(handoutId){
    const h=handout(handoutId); if(!h) return {};
    if(!h.pageTexts) h.pageTexts={};
    return h.pageTexts;
  }
  function setPageText(handoutId, key, html){
    const h=handout(handoutId); if(!h) return false;
    if(!h.pageTexts) h.pageTexts={};
    const val=String(html==null?'':html).trim();
    if(val) h.pageTexts[key]=val; else delete h.pageTexts[key];
    saveHandout(h); return true;
  }
  function pageText(handoutId, key){
    return (handout(handoutId)||{}).pageTexts?.[key]||'';
  }
  /* 页面元素拖动后的位置偏移（相对原位的 dx/dy，px）。和文字改写一样按讲义存，
     重渲染时套在元素的 transform 上；归零即删除。 */
  function setPagePos(handoutId, key, x, y){
    const h=handout(handoutId); if(!h) return false;
    if(!h.pagePos) h.pagePos={};
    const dx=Math.round(x||0), dy=Math.round(y||0);
    if(dx||dy) h.pagePos[key]={x:dx,y:dy}; else delete h.pagePos[key];
    saveHandout(h); return true;
  }
  function pagePos(handoutId, key){
    return (handout(handoutId)||{}).pagePos?.[key]||null;
  }

  /* ---- 设置 ---- */
  function settings(){ return state.settings; }
  function updateSettings(patch){ Object.assign(state.settings,patch); save(); }

  function reset(){ state=fresh(); save(); }

  /* 启动时把历史「有知识点但标成未打标」的个人题补齐一次（幂等） */
  migrateTags();

  return {get,hasLocal,save,hydrate,reset,beginDraft,endDraft,draft,saveHandout,questions,question,questionsInOrder,compareQuestionDifficulty,moreQuestions,prepareModuleQuestions,consolidationQuestions,addQuestion,updateQuestion,moveToPublic,applyTags,
          handouts,handout,addHandout,updateHandout,deleteHandout,swapQuestion,addQuestionToLecture,
          removeQuestionFromLecture,setQuestionText,questionText,setPageText,pageText,pageTexts,setPagePos,pagePos,
          blockCount,setBlockCount,appendQuestion,moveLecture,moveBlock,handoutCount,
          addLecture,addBlock,removeLecture,
          splitTag,setSplitTag,splitTagCount,migrateTags,
          addTaggingRun,taggedDone,markTagged,markTaggedBatch,isTaggedDone,settings,updateSettings};
})();
