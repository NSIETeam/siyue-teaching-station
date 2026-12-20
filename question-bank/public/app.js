const $ = id => document.getElementById(id);
/** 站点可能挂在子路径（反向代理），所有接口与静态资源都按当前目录解析。 */
const BASE = new URL('.', document.baseURI).pathname.replace(/\/$/, '');
const apiPath = path => (path.startsWith('/') ? BASE + path : path);
const state = {token: sessionStorage.getItem('siyue.qb.token') || '', user: null, catalog: null, batch: null, validation: null, requestId: null, reviewOffset: 0, reviewTotal: 0, banks: [], bank: null};
const el = (tag, text, className) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node;};
const STATUS_LABEL = {needs_completion: '待补全', pending_review: '待复核', approved: '已通过', rejected: '已退回'};
const statusText = value => STATUS_LABEL[value] ?? value;

/** 非安全上下文（http 内网 IP）下没有 crypto.randomUUID，用 getRandomValues 生成 v4。 */
function uuid() {
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function notify(message, error = false) {$('notice').textContent = message || ''; $('notice').className = error ? 'message error' : 'message';}
/** 没有令牌时依赖主站会话 Cookie（网关把 Cookie 换成 Bearer），所以不能带空 Authorization。 */
const authHeaders = () => (state.token ? {Authorization: `Bearer ${state.token}`} : {});
async function api(path, method = 'GET', payload) {
  const response = await fetch(apiPath(path), {method, credentials: 'same-origin',
    headers: {...authHeaders(), ...(payload ? {'Content-Type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {const error = new Error(data.message || '请求失败'); error.details = data; error.status = response.status; throw error;}
  return data;
}
async function apiBlob(path) {
  const response = await fetch(apiPath(path), {credentials: 'same-origin', headers: authHeaders()});
  if (!response.ok) throw new Error('附件读取失败');
  return URL.createObjectURL(await response.blob());
}
function fillSubjects(id) {for (const item of state.catalog.subjects) $('' + id).append(new Option(item.name, item.code));}
function fillStages(id) {for (const item of state.catalog.stages) $('' + id).append(new Option(item.name, item.code));}
function invalidateBatch() {state.validation = null; state.requestId = uuid(); $('upload-batch').disabled = true; $('batch-summary').replaceChildren(); $('batch-errors').replaceChildren();}
function showIssues(target, result) {
  target.replaceChildren();
  for (const item of [...(result.errors || []), ...(result.warnings || [])]) {
    const where = item.row ? `第${item.row}行` : item.index >= 0 ? `第${item.index + 1}题` : '本批次';
    target.append(el('p', `${where} · ${item.path ? item.path + ' · ' : ''}${item.message}`, result.errors?.includes(item) ? 'issue error' : 'issue warning'));
  }
}
function showDuplicates(target, duplicates) {
  if (!duplicates?.length) return;
  target.append(el('p', `已跳过 ${duplicates.length} 道完全重复题：`, 'issue warning'));
  for (const item of duplicates) {
    const where = item.row ? `第${item.row}行` : `第${item.index + 1}题`;
    target.append(el('p', `${where} · ${item.reason}`, 'issue warning'));
  }
}
function batchPayload() {
  return {format: state.batch.format, content: state.batch.content, fileName: state.batch.name, requestId: state.requestId,
    rightsConfirmed: $('batch-rights').checked,
    defaults: {schemaVersion: '1.0', subject: $('batch-subject').value, stage: $('batch-stage').value, grade: $('batch-grade').value,
      source: {kind: $('batch-source-kind').value, title: $('batch-source').value, license: $('batch-license').value}}};
}
async function validateBatch() {
  if (!state.batch) return;
  if (!$('batch-rights').checked) {notify('请先确认来源授权和匿名化要求。', true); return;}
  $('validate-batch').disabled = true; notify('正在预检，不会写入题库…');
  try {
    const result = await api('/api/uploads/validate', 'POST', batchPayload()); state.validation = result;
    $('batch-summary').replaceChildren(el('span', `共 ${result.total} 题`), el('span', `可提交 ${result.accepted} 题`), el('span', `完全重复 ${result.duplicates.length} 题`));
    showIssues($('batch-errors'), result); showDuplicates($('batch-errors'), result.duplicates);
    $('upload-batch').disabled = !result.valid;
    notify(result.valid ? '预检通过。确认后进入待补全/待复核，不会直接发布。' : '预检未通过，本批不会写入；请按行修正后重新选择文件。', !result.valid);
  } catch (error) {showIssues($('batch-errors'), error.details ?? {}); notify(error.message, true);}
  finally {$('validate-batch').disabled = false;}
}
async function uploadBatch() {
  if (!state.validation?.valid) return;
  $('upload-batch').disabled = true;
  try {
    const result = await api('/api/uploads', 'POST', batchPayload());
    $('batch-summary').replaceChildren(el('strong', '上传成功'), el('span', `批次号：${result.id}`), el('span', `接收 ${result.accepted} 题，跳过重复 ${result.duplicates} 题`), el('span', '请通知同学科复核员审核。'));
    showDuplicates($('batch-errors'), result.duplicateItems);
    notify(`批次 ${result.id} 已完成。`);
    state.validation = null;
  } catch (error) {showIssues($('batch-errors'), error.details ?? {}); notify(error.message, true);}
  finally {$('upload-batch').disabled = !state.validation?.valid;}
}
function switchTab(name) {
  document.querySelectorAll('[data-tab]').forEach(button => button.classList.toggle('active', button.dataset.tab === name));
  for (const tab of ['banks', 'batch', 'single', 'history', 'review', 'audit']) $('panel-' + tab).hidden = tab !== name;
  notify('');
  if (name === 'banks') void loadBanks();
  if (name === 'history') void loadHistory();
  if (name === 'review') void loadReview();
  if (name === 'audit') void loadAudit();
}
/** 选中某个细分科目题库：后续批量与单题上传都锁定到该题库。 */
function selectBank(bank) {
  state.bank = bank;
  for (const id of ['batch-subject', 'batch-stage', 'single-subject', 'single-stage']) {$(id).value = id.endsWith('subject') ? bank.subject : bank.stage; $(id).disabled = true;}
  $('batch-bank').textContent = `当前题库：${bank.name}（${bank.materialLabel}）。更换题库请回到「科目题库」。`;
  invalidateBatch();
  switchTab('batch');
  notify(`已选题库「${bank.name}」，请上传该科目的题目。`);
}
async function loadBanks() {
  const root = $('bank-list'); root.replaceChildren(el('p', '正在读取题库…'));
  try {
    const data = await api('/api/banks'); state.banks = data.items; renderBanks();
    // 支持从教研室站深链进入：?subject=physics&stage=junior
    const query = new URLSearchParams(location.search);
    if (!state.bank && query.get('subject') && query.get('stage')) {
      const target = state.banks.find(bank => bank.subject === query.get('subject') && bank.stage === query.get('stage'));
      if (target) selectBank(target);
    }
  } catch (error) {root.replaceChildren(el('p', error.message, 'error'));}
}
function renderBanks() {
  const root = $('bank-list'); root.replaceChildren();
  const stage = $('bank-stage-filter').value, subject = $('bank-subject-filter').value;
  const keyword = $('bank-keyword').value.trim();
  const rows = state.banks.filter(bank => (!stage || bank.stage === stage) && (!subject || bank.subject === subject)
    && (!keyword || bank.name.includes(keyword) || bank.subjectName.includes(keyword) || bank.materialLabel.includes(keyword)));
  if (!rows.length) {root.append(el('p', '没有匹配的科目题库。', 'muted')); return;}
  const reviewer = state.user?.role === 'reviewer';
  for (const bank of rows) {
    const card = el('article', undefined, 'bank-card');
    card.append(el('h3', bank.name), el('p', bank.materialLabel, 'muted'));
    const stats = el('p', reviewer
      ? `全库 ${bank.total} 题 · 待复核 ${bank.byStatus?.pending_review ?? 0} · 待补全 ${bank.byStatus?.needs_completion ?? 0} · 已通过 ${bank.byStatus?.approved ?? 0}`
      : `我上传 ${bank.mine} 题 · 教研室共享 ${bank.shared} 题`, 'meta');
    card.append(stats);
    const button = el('button', bank.mine || bank.total ? '继续上传' : '上传首批题目', 'primary');
    button.type = 'button'; button.onclick = () => selectBank(bank);
    card.append(button); root.append(card);
  }
}
async function loadHistory() {
  const root = $('history-list'); root.replaceChildren(el('p', '正在读取…'));
  try {
    const data = await api('/api/batches?limit=50'); root.replaceChildren();
    if (!data.items.length) root.append(el('p', '暂无上传记录。', 'muted'));
    for (const row of data.items) {
      const card = el('article', undefined, 'record');
      card.append(el('strong', row.fileName), el('span', `${row.accepted} 题接收 · ${row.duplicates} 题重复 · ${new Date(row.createdAt).toLocaleString()}`), el('code', row.id));
      const details = el('details'), summary = el('summary', '查看每题状态'); details.append(summary);
      details.addEventListener('toggle', async () => {
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded = '1';
        try {
          const batch = await api('/api/batches/' + row.id);
          for (const q of batch.questions) details.append(el('p', `${q.subject} · ${q.grade} · ${q.stem.slice(0, 80)} · ${statusText(q.status)}${q.reviewNote ? ' · ' + q.reviewNote : ''}`));
        } catch (error) {details.append(el('p', `读取失败：${error.message}`, 'error'));}
      });
      card.append(details); root.append(card);
    }
    if (data.total > data.items.length) root.append(el('p', `仅显示最近 ${data.items.length} 批，共 ${data.total} 批。`, 'muted'));
  } catch (error) {root.replaceChildren(el('p', error.message, 'error'));}
}
async function renderAsset(asset) {
  const wrap = el('figure', undefined, 'asset');
  wrap.append(el('figcaption', asset.altText || asset.id));
  try {
    const url = await apiBlob(asset.url);
    const kind = asset.kind;
    const node = el(kind === 'image' ? 'img' : kind === 'audio' ? 'audio' : kind === 'video' ? 'video' : 'a');
    if (kind === 'attachment') {node.href = url; node.textContent = '打开附件'; node.target = '_blank'; node.rel = 'noreferrer';}
    else {node.src = url; if (kind !== 'image') node.controls = true; else node.alt = asset.altText || '题目图片';}
    wrap.append(node);
  } catch {wrap.append(el('p', '附件读取失败', 'error'));}
  return wrap;
}
async function loadReview() {
  const root = $('review-list'); root.replaceChildren(el('p', '正在读取…'));
  try {
    const data = await api(`/api/questions?scope=review&limit=20&offset=${state.reviewOffset}`);
    state.reviewTotal = data.total; root.replaceChildren();
    if (!data.items.length) root.append(el('p', '当前没有待复核题目。', 'muted'));
    for (const row of data.items) {
      const q = row.question, card = el('article', undefined, 'review-card');
      card.append(el('div', `${q.subject} · ${q.stage} · ${q.grade} · ${q.questionType}`, 'meta'), el('p', q.stem, 'stem'),
        el('p', `答案：${q.answer || '（待补）'}`, 'muted'), el('p', `知识点：${q.knowledgePoints.map(k => k.name).join('；') || '（待补）'}`, 'muted'),
        el('p', `难度：知识 ${q.difficulty.knowledge} / 题型 ${q.difficulty.task} · ${q.difficulty.rationale || '待定级依据'}`, 'muted'),
        el('p', `来源：${q.source.title} · ${q.source.license || '许可待补'}`, 'muted'), el('p', `状态：${statusText(row.status)}`, 'status'));
      if (q.material?.text) card.append(el('p', `共用材料：${q.material.text}`, 'muted'));
      const assetBox = el('div', undefined, 'assets');
      for (const asset of q.assets ?? []) assetBox.append(await renderAsset(asset));
      if (assetBox.childElementCount) card.append(assetBox);
      const actions = el('div', 'actions'), approve = el('button', '复核通过', 'primary'), reject = el('button', '退回', 'quiet');
      approve.type = reject.type = 'button';
      approve.onclick = () => void review(row.id, 'approve', '字段、来源与学科内容已复核', approve);
      reject.onclick = () => {const note = prompt('请填写退回原因（上传者可见）'); if (note) void review(row.id, 'reject', note, reject);};
      actions.append(approve, reject); card.append(actions); root.append(card);
    }
    $('review-pager').hidden = data.total <= 20;
    $('review-page').textContent = `第 ${Math.floor(state.reviewOffset / 20) + 1} / ${Math.max(1, Math.ceil(data.total / 20))} 页 · 共 ${data.total} 题`;
    $('review-prev').disabled = state.reviewOffset === 0;
    $('review-next').disabled = state.reviewOffset + 20 >= data.total;
  } catch (error) {root.replaceChildren(el('p', error.message, 'error'));}
}
async function review(id, decision, note, button) {
  button.disabled = true;
  try {await api('/api/reviews/' + id, 'POST', {decision, note}); notify(decision === 'approve' ? '已通过复核。' : '已退回并记录原因。'); await loadReview();}
  catch (error) {notify(error.message + (error.details?.errors ? '：' + error.details.errors.map(item => item.message).join('；') : ''), true); button.disabled = false;}
}
async function loadAudit() {
  const root = $('audit-list'); root.replaceChildren(el('p', '正在读取…'));
  try {
    const data = await api('/api/audit?limit=50'); root.replaceChildren();
    if (!data.items.length) root.append(el('p', '暂无审计记录。', 'muted'));
    for (const row of data.items) {
      const card = el('article', undefined, 'record');
      card.append(el('strong', row.action),
        el('span', `${row.actorName || row.actorId}（${ROLE_LABEL[row.actorRole] ?? row.actorRole}） · ${new Date(row.at).toLocaleString()}`),
        el('code', row.targetId || '—'));
      if (row.detail && Object.keys(row.detail).length) card.append(el('p', JSON.stringify(row.detail), 'muted'));
      root.append(card);
    }
    if (data.total > data.items.length) root.append(el('p', `仅显示最近 ${data.items.length} 条，共 ${data.total} 条。`, 'muted'));
  } catch (error) {root.replaceChildren(el('p', error.message, 'error'));}
}
function fileKind(type) {return type.startsWith('image/') ? 'image' : type.startsWith('audio/') ? 'audio' : type.startsWith('video/') ? 'video' : 'attachment';}
async function readAssets(input) {
  if (input.files.length > 8) throw new Error('每题最多8个附件');
  const assets = [];
  for (const [index, file] of [...input.files].entries()) {
    if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name} 超过5MB`);
    const dataUrl = await new Promise((resolve, reject) => {const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);});
    assets.push({id: `asset-${index + 1}`, kind: fileKind(file.type), mediaType: file.type, dataBase64: dataUrl.split(',')[1], altText: file.name});
  }
  return assets;
}
function singleQuestion(assets) {
  const options = $('single-options').value.split(/\r?\n/).map(v => v.trim()).filter(Boolean).map((part, index) => {
    const match = /^([A-Za-z]|\d{1,2})\s*[.、=:：]\s*([\s\S]+)$/.exec(part);
    return match ? {key: match[1].toUpperCase(), text: match[2]} : {key: String.fromCharCode(65 + index), text: part};
  });
  return {schemaVersion: '1.0', subject: $('single-subject').value, stage: $('single-stage').value, grade: $('single-grade').value,
    questionType: $('single-type').value, stem: $('single-stem').value, options, answer: $('single-answer').value,
    answerOrigin: $('single-answer').value.trim() ? 'teacher' : 'unanswered', analysis: $('single-analysis').value,
    knowledgePoints: $('single-knowledge').value.split(/[;；、]/).map(name => name.trim()).filter(Boolean).map(name => ({name})),
    difficulty: {knowledge: $('single-knowledge-difficulty').value, task: $('single-task-difficulty').value, rationale: $('single-difficulty-rationale').value},
    material: {groupId: $('single-material-group').value, text: $('single-material').value, assetIds: assets.map(a => a.id)},
    source: {kind: $('single-source-kind').value, title: $('single-source').value, license: $('single-license').value}, assets, visibility: 'private'};
}
async function submitSingle(event) {
  event.preventDefault();
  if (!$('single-rights').checked) return;
  const button = event.target.querySelector('button[type=submit]'); button.disabled = true; notify('正在预检单题…');
  try {
    const question = singleQuestion(await readAssets($('single-assets')));
    const base = {items: [question], rightsConfirmed: true};
    const checked = await api('/api/uploads/validate', 'POST', base);
    if (!checked.valid) {showIssues($('batch-errors'), checked); switchTab('batch'); notify('单题预检未通过，错误已显示在批量页。', true); return;}
    const result = await api('/api/uploads', 'POST', {...base, requestId: uuid(), fileName: '教师单题录入'});
    const first = result.questions?.[0];
    if (!first) {notify(result.duplicates ? '该题与题库已有题目完全重复，未重复入库。' : '未接收任何题目。', true); return;}
    notify(`已接收 1 题，批次 ${result.id}，状态为 ${statusText(first.status)}。`);
  } catch (error) {notify(error.message, true);}
  finally {button.disabled = false;}
}
const ROLE_LABEL = {teacher: '教师', reviewer: '复核员', agent: 'Agent'};
async function enter() {
  try {
    state.user = await api('/api/me');
    const scope = state.user.role === 'reviewer'
      ? (state.user.subjects === '*' || !state.user.subjects ? '全学科' : `复核学科：${state.user.subjects.join('、')}`)
      : '';
    $('identity').textContent = `${state.user.name} · ${ROLE_LABEL[state.user.role] ?? state.user.role}${scope ? ' · ' + scope : ''}`;
    $('login').hidden = true; $('workspace').hidden = false;
    $('review-tab').hidden = state.user.role !== 'reviewer';
    $('audit-tab').hidden = state.user.role !== 'reviewer';
    await loadBanks();
  } catch (error) {
    state.user = null;
    $('workspace').hidden = true; $('login').hidden = false; $('identity').textContent = '未连接';
    $('login-message').textContent = state.token ? error.message : '请先在主站登录（教研室统一登录），或使用管理员发放的令牌。';
    if (state.token) {sessionStorage.removeItem('siyue.qb.token'); state.token = '';}
  }
}
async function init() {
  state.catalog = await (await fetch(apiPath('/api/catalog'))).json();
  fillSubjects('batch-subject'); fillSubjects('single-subject'); fillStages('batch-stage'); fillStages('single-stage');
  fillSubjects('bank-subject-filter'); fillStages('bank-stage-filter');
  $('batch-stage').value = $('single-stage').value = 'junior'; invalidateBatch();
  await enter();
}
async function selectFile(file) {
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) {notify('文本文件不能超过4MB；图音附件请用单题录入。', true); return;}
  const content = await file.text();
  if ((content.match(/\uFFFD/g) ?? []).length > 8) {notify('该文件不是 UTF-8 编码。请在 Excel 中“另存为 → CSV UTF-8（逗号分隔）”后重新选择。', true); return;}
  state.batch = {name: file.name, format: file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json', content};
  $('drop-zone').firstChild.textContent = file.name + ' ';
  invalidateBatch(); $('validate-batch').disabled = false; notify('文件已读取，请补齐本批默认信息并预检。');
}
$('login-form').addEventListener('submit', async event => {event.preventDefault(); state.token = $('token').value.trim(); sessionStorage.setItem('siyue.qb.token', state.token); $('login-message').textContent = ''; await enter();});
$('logout').onclick = () => {sessionStorage.removeItem('siyue.qb.token'); state.token = ''; state.user = null; state.bank = null; $('workspace').hidden = true; $('login').hidden = false; $('identity').textContent = '未连接'; $('token').value = ''; $('login-message').textContent = '';};
document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => {
  const name = button.dataset.tab;
  if ((name === 'batch' || name === 'single') && !state.bank) {notify('请先在「科目题库」里选择要上传的题库。', true); switchTab('banks'); return;}
  switchTab(name);
});
$('batch-file').onchange = () => {void selectFile($('batch-file').files[0]);};
$('drop-zone').addEventListener('dragover', event => {event.preventDefault(); $('drop-zone').classList.add('dragging');});
$('drop-zone').addEventListener('dragleave', () => $('drop-zone').classList.remove('dragging'));
$('drop-zone').addEventListener('drop', event => {event.preventDefault(); $('drop-zone').classList.remove('dragging'); void selectFile(event.dataTransfer.files[0]);});
for (const id of ['batch-subject', 'batch-stage', 'batch-grade', 'batch-source', 'batch-license', 'batch-source-kind', 'batch-rights']) $(id).addEventListener('change', invalidateBatch);
$('validate-batch').onclick = validateBatch; $('upload-batch').onclick = uploadBatch; $('single-form').onsubmit = submitSingle;
$('refresh-history').onclick = loadHistory; $('refresh-review').onclick = () => {state.reviewOffset = 0; void loadReview();};
$('refresh-banks').onclick = loadBanks;
$('refresh-audit').onclick = loadAudit;
for (const id of ['bank-stage-filter', 'bank-subject-filter', 'bank-keyword']) $(id).addEventListener('input', renderBanks);
$('review-prev').onclick = () => {state.reviewOffset = Math.max(0, state.reviewOffset - 20); void loadReview();};
$('review-next').onclick = () => {state.reviewOffset += 20; void loadReview();};
void init();
