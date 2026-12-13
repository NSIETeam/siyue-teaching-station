const $ = id => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const production = location.pathname.startsWith('/miniapp/');
const apiRoot = '/miniapp/api/v1/seasonal-handouts';
const roleNames = {knowledge:'知识点', example:'例题', exercise:'练习题', test:'限时训练'};
const gradeNames = {7:'初一',8:'初二',9:'初三'};
const seasonNames = {春:'春季',寒:'寒假',秋:'秋季',暑:'暑假'};
const selectors = ['grade','season','tier'].map($);
const state = {plan:null, revision:0, at:0, edits:0, savedEdits:0, busy:false, saving:null,
  timer:null, controller:null, output:new Map(), resources:[]};

let client;
let curriculum;
if (production) {
  $('library').hidden = false;
  $('home').href = '/miniapp/workbench/';
  client = await import('/miniapp/shared/client.mjs');
} else {
  $('home').href = '/';
}

async function response(path, options = {}) {
  const headers = options.body === undefined ? {} : {'Content-Type':'application/json'};
  const token = client?.currentBrowserToken() || '';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(apiRoot + path, {...options, headers, cache:'no-store',
    body: options.body === undefined ? undefined : JSON.stringify(options.body)});
  if (!res.ok) {
    const info = await res.json().catch(() => null);
    throw Object.assign(Error(info?.error || `请求失败（${res.status}）`), {status:res.status});
  }
  if (client && token !== client.currentBrowserToken()) throw Error('登录账号已变化，请刷新页面');
  return res;
}

function api(path, options) {
  return client ? client.api('/seasonal-handouts' + path, options) :
    response(path,options).then(res => res.json());
}

function say(message, error = false) {
  const status = $('status');
  status.textContent = message;
  status.classList.toggle('error',error);
}

const route = key => '/outlines/' + encodeURIComponent(key);
const currentLecture = () => state.plan?.lectures[state.at];
const dirty = () => state.edits !== state.savedEdits;

function action(label, fn, {primary=false, disabled=false, title=label} = {}) {
  const button = el('button', label, primary ? 'primary compact' : 'secondary compact');
  button.type = 'button';
  button.disabled = disabled || state.busy;
  button.title = title;
  button.addEventListener('click',fn);
  return button;
}

function field(label, value, update, type='text', attrs={}) {
  const control = el(type==='textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') control.type = type;
  control.value = value;
  Object.assign(control,attrs);
  control.disabled = state.busy;
  control.addEventListener('input', () => {
    update(type==='number' ? control.valueAsNumber : control.value);
    changed();
  });
  const wrapper = el('label',label);
  wrapper.append(control);
  return wrapper;
}

function choice(label, value, choices, change, disabled=false) {
  const wrap=el('label',label), select=el('select');
  for (const [id,name] of choices) {
    const option=el('option',name);
    option.value=id; select.append(option);
  }
  select.value=value ?? '';
  select.disabled=state.busy || disabled;
  select.addEventListener('change',()=>{ change(select.value); render(); });
  wrap.append(select);
  return wrap;
}

function editionControls(lecture) {
  const section=el('div',undefined,'edit-fields');
  const plan=state.plan;
  const units=curriculum.units.filter(u=>u.editionId===plan.editionId);
  section.append(choice('当前大纲教材版本',plan.editionId,[
    ['','不绑定教材（使用原规则）'],...curriculum.editions.map(e=>[e.id,e.label])
  ],id=>{
    if (!id && plan.lectures.some(l=>l.modules.some(m=>m.cardId)) &&
        !confirm('改为原规则会清除本大纲所有卡片绑定和进度，保留标题、备注。继续？')) return;
    plan.editionId=id || null;
    for (const row of plan.lectures) {
      row.progressUnitId=null;
      if (!id) row.modules.forEach(m=>{m.cardId=null;});
    }
    changed();
  }),choice('本讲允许使用到的教材进度',lecture.progressUnitId,[
    ['','未设进度'],...units.map(u=>[u.id,u.label])
  ],id=>{ lecture.progressUnitId=id || null; changed(); },!plan.editionId));
  return section;
}

function evidenceFor(card,lecture) {
  const box=el('div',undefined,'origin');
  const units=curriculum.units.filter(u=>u.editionId===state.plan.editionId);
  const path=curriculum.links.find(l=>l.cardId===card.id && units.some(u=>u.id===l.unitId));
  const unit=units.find(u=>u.id===path?.unitId);
  const progress=units.find(u=>u.id===lecture.progressUnitId);
  const page=p=>`印刷第 ${p.printedPage} 页${p.pdfPage ? ` / PDF 第 ${p.pdfPage} 页` :
    p.readerPage ? ` / 阅读器第 ${p.readerPage} 页` : ''}`;
  const edition=curriculum.editions.find(e=>e.id===state.plan.editionId);
  box.append(el('p',`掌握要求：${card.mastery}`),el('p',`判断：${card.judgment}`),
    el('p',`不收：${card.exclusions.join('；')}`));
  if (card.prerequisites.length) box.append(el('p','先修：'+card.prerequisites.map(p=>p.title+'：'+p.reason).join('；')));
  if (!path) box.append(el('p','所选教材没有此卡的证据路径。'));
  else {
    const source=curriculum.sources.find(s=>s.id===path.standard.sourceId);
    const std=el('p',`课标${path.standardFit==='direct'?'直接对应':'支撑关联'}：${path.standard.section} · ${page(path.standard.page)}`);
    if (source) {
      const anchor=el('a','查阅课标原件');
      anchor.href=source.locator + (path.standard.page.pdfPage ? '#page='+path.standard.page.pdfPage : '');
      anchor.target='_blank'; anchor.rel='noopener noreferrer';
      std.append(' · ',anchor);
    }
    const textbook=el('p',`教材：${unit.label} · ${path.status==='body-verified' ?
      page(path.page) : path.status==='directory-only' ? '仅目录线索' : '正文页待核'}`);
    const bookSource=curriculum.sources.find(s=>s.id===edition?.sourceId);
    if (bookSource) {
      const anchor=el('a','出版社入口');
      anchor.href=bookSource.locator; anchor.target='_blank'; anchor.rel='noopener noreferrer';
      textbook.append(' · ',anchor);
    }
    box.append(std,textbook);
    if (edition?.editionNote) box.append(el('p',edition.editionNote));
    if (path.auditNote) box.append(el('p',path.auditNote));
    if (progress && progress.order<unit.order) box.append(el('p','此卡超出本讲选定进度。'));
  }
  if (card.status!=='approved') box.append(el('p','卡尚未教研确认，仅可保存绑定，不可据此生成。'));
  return box;
}

function syncSelectors() {
  if (!state.plan) return;
  selectors.forEach(control => { control.value = state.plan[control.id]; });
}

function renderControls() {
  const {plan,busy} = state;
  selectors.forEach(select => { select.disabled = busy; });
  $('add-lecture').disabled = busy || !plan || plan.lectures.length >= 40;
  $('save').disabled = busy || !plan || !dirty();
  $('download').disabled = busy || !plan;
  $('book').disabled = !state.controller && (busy || !plan?.lectures.some(l => l.modules.length));
  $('book').textContent = state.controller ? '停止生成' : 'MiMo 生成整册';
  $('print').disabled = busy || ![...state.output.values()].some(l => l.modules.some(m => m.parts.length));
  $('workspace').setAttribute('aria-busy',String(busy));
}

function renderLectures() {
  const rows = state.plan?.lectures || [];
  const drafts = rows.filter(l => l.sourceKind==='draft').length;
  $('coverage').textContent = rows.length ? `${rows.length} 讲 · ${drafts} 讲待确认` : '暂无讲次';
  $('lectures').replaceChildren(...rows.map((lecture,index) => {
    const button = action('',() => { state.at=index; render(); });
    button.className='lecture';
    button.setAttribute('aria-current',String(index===state.at));
    button.append(el('span',`第 ${lecture.no || '…'} 讲`,'lecture-no'),el('span',lecture.title || '无标题','lecture-name'));
    if (lecture.sourceKind==='draft') button.append(el('span','待确认','badge draft'));
    return button;
  }));
}

function renderEditor() {
  const lecture = currentLecture();
  const editor = $('edit');
  editor.replaceChildren();
  if (!lecture) {
    editor.append(el('p',state.plan ? '新增讲次后即可填写本讲要覆盖的知识点。' : '请选择年级、季节和班型。'));
    return;
  }
  const top = el('div',undefined,'edit-header');
  const buttons = el('div',undefined,'edit-actions');
  buttons.append(
    action('上移',() => moveLecture(-1),{disabled:state.at===0,title:'上移讲次'}),
    action('下移',() => moveLecture(1),{disabled:state.at===state.plan.lectures.length-1,title:'下移讲次'}),
    action('删除',() => {
      if (!confirm(`删除「${lecture.title}」？`)) return;
      state.plan.lectures.splice(state.at,1);
      state.at = Math.max(0,Math.min(state.at,state.plan.lectures.length-1));
      changed(); render();
    },{title:'删除讲次'}),
    action('MiMo 生成本讲',() => generate([lecture.no]),{primary:true,disabled:!lecture.modules.length})
  );
  top.append(el('h2','编辑本讲'),buttons);
  const fields = el('div',undefined,'edit-fields');
  fields.append(field('讲次序号',lecture.no,value => { lecture.no=value; renderLectures(); },'number',{min:1,max:99}),
    field('讲次标题',lecture.title,value => { lecture.title=value; renderLectures(); },'text',{maxLength:160}));
  const origin = el('p',lecture.origin || '自编讲次','origin');
  if (lecture.sourceKind==='draft') {
    origin.append(' ',action('确认讲次',() => { lecture.sourceKind='edited'; changed(); render(); }));
  }
  editor.append(top,fields,origin);
  if (curriculum) editor.append(editionControls(lecture));
  const moduleHeading = el('div',undefined,'module-header');
  moduleHeading.append(el('h2','知识点模块'),action('＋ 新增知识点',() => {
    lecture.modules.push({title:'新知识点',note:'',preferredId:null});
    changed(); render();
  },{disabled:lecture.modules.length>=40}));
  editor.append(moduleHeading);
  if (!lecture.modules.length) editor.append(el('p','添加要讲的知识点。MiMo 会复用原稿模块或按主题组装。','origin'));
  const list = el('div',undefined,'module-list');
  lecture.modules.forEach((module,index) => {
    const card=el('article',undefined,'module');
    const head=el('div',undefined,'module-header');
    const actions=el('div',undefined,'edit-actions');
    const move = offset => {
      [lecture.modules[index],lecture.modules[index+offset]]=[lecture.modules[index+offset],lecture.modules[index]];
      changed(); render();
    };
    actions.append(action('上移',() => move(-1),{disabled:!index,title:'上移模块'}),
      action('下移',() => move(1),{disabled:index===lecture.modules.length-1,title:'下移模块'}),
      action('删除',() => { lecture.modules.splice(index,1); changed(); render(); },{title:'删除模块'}));
    head.append(el('span',`模块 ${index+1}`,'module-order'),actions);
    const binding=curriculum?.cards.find(c=>c.id===module.cardId);
    card.append(head,field('知识点',binding?.title ?? module.title,value => { module.title=value; },'text',
      {maxLength:160,readOnly:!!binding}),
      field('参考来源 / 选材要求',module.note,value => { module.note=value; },'textarea',{maxLength:500}));
    if (curriculum) {
      const choices=curriculum.cards.map(c=>[c.id,c.title+(c.status==='approved' ? '' : '（草稿）')]);
      if (module.cardId && !binding) choices.push([module.cardId,'卡已不在证据库，请解绑']);
      card.append(choice('知识点卡',module.cardId,[
        ['','不绑定（按本模块标题与备注选材）'],...choices
      ],id=>{
        module.cardId=id || null;
        if (id) {
          const selected=curriculum.cards.find(c=>c.id===id);
          if (selected) { module.title=selected.title; module.preferredId=null; }
        }
        changed();
      },!state.plan.editionId && !module.cardId));
      if (binding) card.append(evidenceFor(binding,lecture));
    }
    list.append(card);
  });
  editor.append(list);
}

function render() {
  renderControls(); renderLectures(); renderEditor();
}

function moveLecture(step) {
  const {lectures} = state.plan;
  const source = state.at;
  const target = source + step;
  const firstNo = lectures[source].no;
  const secondNo = lectures[target].no;
  [lectures[source],lectures[target]] = [lectures[target],lectures[source]];
  lectures[source].no = firstNo;
  lectures[target].no = secondNo;
  state.at = target;
  changed(); render();
}

function clearOutput() {
  const panel = $('result');
  panel.replaceChildren();
  panel.hidden=true;
  state.resources.forEach(url=>URL.revokeObjectURL(url));
  state.resources=[];
  state.output.clear();
}

function changed() {
  state.edits++;
  if (state.output.size) clearOutput();
  say('有未保存的修改');
  clearTimeout(state.timer);
  state.timer = setTimeout(() => void save(),850);
  renderControls();
}

function validate() {
  const rows = state.plan.lectures;
  const numbers = new Set();
  for (const lecture of rows) {
    if (!Number.isInteger(lecture.no) || lecture.no < 1 || lecture.no > 99 ||
        numbers.has(lecture.no)) throw Error('讲次序号须在 1–99 之间且不能重复');
    numbers.add(lecture.no);
    if (!lecture.title.trim()) throw Error(`请补上第 ${lecture.no} 讲的标题`);
    for (const module of lecture.modules) {
      if (!module.title.trim()) throw Error(`请补上第 ${lecture.no} 讲的模块主题`);
    }
  }
}

async function save() {
  clearTimeout(state.timer);
  if (state.saving) return state.saving;
  if (!state.plan || !dirty()) return true;
  const stamp = state.edits;
  state.saving = (async () => {
    try {
      validate();
      const snapshot = await api(route(state.plan.key),{method:'PUT',body:{revision:state.revision,plan:structuredClone(state.plan)}});
      state.revision=snapshot.revision;
      state.savedEdits=stamp;
      say(dirty() ? '有未保存的修改' : `大纲已保存 · 版本 ${state.revision}`);
      return true;
    } catch (error) {
      say(error.status===409 ? '其他窗口已保存新版本。请先导出本窗口大纲，再刷新合并。' : error.message,true);
      return false;
    }
  })();
  const ok = await state.saving;
  state.saving=null;
  if (ok && dirty()) state.timer=setTimeout(() => void save(),300);
  renderControls();
  return ok;
}

async function flushEdits() {
  while (dirty()) if (!await save()) return false;
  return true;
}

async function load(key) {
  if (state.busy) return;
  state.busy=true; render();
  try {
    if (!await flushEdits()) return;
    say('正在载入大纲…');
    const response = await api(route(key));
    clearOutput();
    state.plan=response.plan;
    state.revision=response.revision;
    state.edits=state.savedEdits=0;
    state.at=0;
    const url=new URL(location.href);
    url.searchParams.set('plan',key);
    history.replaceState(null,'',url);
    say(response.revision ? `已保存 · 版本 ${response.revision}` : '可直接修改历史大纲');
  } catch (error) { say(error.message,true); }
  finally { state.busy=false; syncSelectors(); render(); }
}

async function generate(sequence) {
  if (state.busy) return;
  state.busy=true;
  render();
  const errors=[];
  let assembled=0;
  let done=0;
  let generated=0;
  try {
    if (!await flushEdits()) return;
    for (const no of sequence) state.output.delete(no);
    $('result').hidden=true;
    state.controller=new AbortController();
    renderControls();
    const signal=state.controller.signal;
    for (const no of sequence) {
      if (signal.aborted) break;
      say(`正在组题和复核 · ${done+1}/${sequence.length} · 第 ${no} 讲`);
      try {
        const lecture=await api(`${route(state.plan.key)}/lectures/${no}?revision=${state.revision}`,
          {method:'POST',signal});
        state.output.set(no,lecture);
        generated++;
        assembled+=lecture.modules.filter(module=>module.mode==='compose').length;
      } catch (error) {
        if (signal.aborted) break;
        errors.push(`第 ${no} 讲 · ${error.message}`);
        if ([401,409,429,503].includes(error.status)) break;
      }
      done++;
    }
    const result = await renderOutput();
    const prefix=signal.aborted ? '已停止' : '生成结束';
    const details=[`${prefix} · 已生成 ${generated}/${sequence.length} 讲`];
    if (assembled) details.push(`组装 ${assembled} 个知识点`);
    if (result.failed) details.push(`${result.failed} 张原页需重新加载`);
    if (errors.length) details.push(errors.slice(0,3).join('；'));
    say(details.join(' · '),!!(errors.length || result.failed));
    if (state.output.size) $('result').scrollIntoView({block:'start'});
  } finally { state.controller=null; state.busy=false; render(); }
}

function renderPart(part,pending) {
  const role=roleNames[part.role];
  if (part.text) {
    const draft=el('section',undefined,'fragment authored');
    draft.append(el('h5',`${role} · MiMo 编写`),el('p',part.text));
    if (part.solution && part.role==='example') {
      draft.append(el('h5','解答'),el('p',part.solution));
    } else if (part.solution) {
      const details=el('details',undefined,'screen-only');
      details.append(el('summary','核对答案'),el('p',part.solution));
      draft.append(details);
    }
    return draft;
  }
  const figure=el('figure',undefined,'fragment');
  const source=part.source ? ` · ${part.source.book} · 原讲 ${part.source.number}` : '';
  const pages=[...new Set(part.images.map(image=>image.page))];
  figure.append(el('figcaption',`${role} · ${part.label}${source} · 原稿第 ${pages.join('、')} 页`));
  for (const page of part.images) {
    const img=el('img');
    img.alt=`${role}原稿第 ${page.page} 页`;
    figure.append(img);
    pending.push({img,page});
  }
  return figure;
}

async function renderOutput() {
  const panel = $('result');
  panel.replaceChildren();
  state.resources.forEach(url=>URL.revokeObjectURL(url));
  state.resources=[];
  panel.hidden=!state.output.size;
  if (panel.hidden) return {failed:0};
  const plan=state.plan;
  panel.append(el('h2',`${gradeNames[plan.grade]} ${seasonNames[plan.season]} ${plan.tier} 班数学讲义`));
  const pending=[];
  for (const entry of plan.lectures) {
    const lecture=state.output.get(entry.no);
    if (!lecture) continue;
    const section=el('article',undefined,'result-lecture');
    section.append(el('h3',`第 ${lecture.no} 讲 · ${lecture.title}`));
    if (lecture.model) section.append(el('p','MiMo · '+lecture.model,'origin screen-only'));
    for (const module of lecture.modules) {
      section.append(el('h4',module.title));
      if (module.cardId) section.append(el('p','选材边界：知识点卡 · '+module.curriculumVersion,'origin screen-only'));
      if (module.objective) section.append(el('p','教学目标：'+module.objective,'origin screen-only'));
      const source=module.source;
      const subtitle=source
        ? `整组原稿 · ${source.topic===module.title ? '' : source.topic+' · '}${source.book} · 原讲 ${source.number} · 第 ${source.page} 页起`
        : 'MiMo 组装';
      section.append(el('p',subtitle,'origin'));
      for (const part of module.parts) section.append(renderPart(part,pending));
    }
    panel.append(section);
  }
  let cursor=0;
  let failed=0;
  const worker = async () => {
    while (cursor<pending.length) {
      const {img,page}=pending[cursor++];
      try {
        const asset=await response('/images/'+encodeURIComponent(page.name));
        const url=URL.createObjectURL(await asset.blob());
        state.resources.push(url);
        img.src=url;
        await img.decode();
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({length:Math.min(6,pending.length)},worker));
  $('print').dataset.imagesReady=String(!failed);
  return {failed};
}

selectors.forEach(select=>select.addEventListener('change',()=>load(selectors.map(s=>s.value).join('-'))));
$('save').addEventListener('click',()=>void save());
$('add-lecture').addEventListener('click',()=>{
  const used=new Set(state.plan.lectures.map(l=>l.no));
  const no=Array.from({length:99},(_,i)=>i+1).find(n=>n>Math.max(0,...used)) ||
    Array.from({length:99},(_,i)=>i+1).find(n=>!used.has(n));
  state.plan.lectures.push({no,title:'新讲次',origin:'自编讲次',sourceKind:'edited',bookId:null,modules:[]});
  state.at=state.plan.lectures.length-1;
  changed(); render();
});
$('book').addEventListener('click',()=>{
  if (state.controller) state.controller.abort();
  else void generate(state.plan.lectures.filter(l=>l.modules.length).map(l=>l.no));
});
$('print').addEventListener('click',()=>{
  if ($('print').dataset.imagesReady!=='true') {
    say('有原页未载入，请重新生成后再打印',true);
    return;
  }
  window.print();
});
$('download').addEventListener('click',()=>{
  const blob=new Blob([JSON.stringify({revision:state.revision,plan:state.plan},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const anchor=el('a');
  anchor.href=url; anchor.download='四季数学讲义大纲-'+state.plan.key+'.json'; anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
window.addEventListener('beforeunload',event=>{
  if (dirty() || state.controller) { event.preventDefault(); event.returnValue=''; }
});

try {
  const meta=await api('/');
  curriculum=meta.curriculum;
  $('inventory').textContent=`历史讲义 ${meta.counts.books} 份 · 已拆 ${meta.counts.modules.toLocaleString('zh-CN')} 个知识点模块`;
  const requested=new URL(location.href).searchParams.get('plan');
  await load(meta.plans.some(p=>p.key===requested) ? requested : '7-春-S');
} catch (error) { say(error.message,true); $('workspace').setAttribute('aria-busy','false'); }
