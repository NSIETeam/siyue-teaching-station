/* WorkBuddy 拆题包只在本机预览；显式提交才调用现有的私有自供题草稿接口。 */
(function () {
  const endpoint = '/library-workspace/custom';
  const ownLibrary = '/miniapp/workbench/#question-bank';
  const size = 8;
  const esc = Utils.esc;
  const fields = [
    ['stem', '题干与选项', 20000], ['answer', '答案 / 解析（仅教师）', 20000],
    ['subject', '学科', 60], ['grade', '年级', 60], ['knowledge', '知识点（逗号分隔）', 420],
    ['edition', '教材版本', 60], ['difficulty', '难度', 60], ['source', '来源', 500],
  ];
  const split = text => [...new Set(text.split(/[,，、;；]/).map(x => x.trim()).filter(Boolean))];
  const statusText = {queued: '已选，尚未保存', saved: '已保存，待本人确认', existing: '已存在，未重复保存', confirmed: '已存在，已确认', failed: '未保存，可重试'};
  const done = row => ['saved', 'existing', 'confirmed'].includes(row.status);
  const subjects = {math: '数学', english: '英语', physics: '物理', chemistry: '化学', biology: '生物',
    chinese: '语文', geography: '地理', history: '历史', politics: '政治'};
  const types = {single_choice: '单选题', multi_choice: '多选题', fill_in_blank: '填空题',
    detailed_answer: '解答题', drawing: '作图题', experiment: '实验题'};
  const difficulty = {normal: '常规', easy_error: '易错', challenge: '挑战', qiangji: '强基'};
  const stripInlineFigures = text => text.replace(/!\[[^\[\]\\\r\n]*\]\([^()\s]+\)/g, '').trim();
  const normalizeGrade = text => text.trim().replace(/^[七八九]年级$/, s => ({七年级: '初一', 八年级: '初二', 九年级: '初三'}[s]));

  async function readBundle(file) {
    if (!window.WorkBuddyImport) throw Error('拆题包解析组件未加载，请刷新后重试。');
    if (file.size > WorkBuddyImport.limits.jsonBytes) throw Error('拆题包不能超过 12 MiB，请分批导出。');
    let text;
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer()); }
    catch (_) { throw Error('无法读取文件，请使用 UTF-8 编码的 JSON。'); }
    const result = WorkBuddyImport.parse(text);
    if (!result.ok) throw Error(result.errors.find(x => x.scope === 'bundle')?.message || '不支持的拆题包格式。');
    const rows = result.questions.map(row => {
      const groups = row.imageRefs;
      const image = name => ({name, uri: result.images[name]});
      const errors = [];
      if (groups.stem.length > 1) errors.push('自供题当前只支持一张题干原图');
      if (groups.answer.length) errors.push('自供题当前不能保存答案配图');
      if (groups.extra.length) errors.push('有配图未明确标注属于题干还是答案，请在原 JSON 中补充引用');
      const subjectCode = row.subject.replace(/^(primary|junior|senior)_/, '');
      return {
        index: row.index, problem: errors.length ? errors.join('；') + '。这道题不能直接保存，不会丢图后入库。' : '',
        image: groups.stem.length === 1 ? image(groups.stem[0]) : null,
        stemImages: groups.stem.map(image), answerImages: groups.answer.map(image), extraImages: groups.extra.map(image),
        questionType: types[row.question_type], chapter: [row.category_compulsory, row.category_chapter].filter(Boolean).join(' / '),
        draft: {stem: stripInlineFigures(row.content), answer: stripInlineFigures(row.answer_markdown),
          subject: Object.hasOwn(subjects, subjectCode) ? subjects[subjectCode] : row.subject,
          grade: normalizeGrade(row.grade),
          knowledge: row.category_knowledge, edition: row.edition, difficulty: difficulty[row.difficulty], source: row.source},
      };
    });
    return {rows, invalid: result.errors};
  }

  function problem(row) {
    if (row.problem) return row.problem;
    if (!row.draft.subject.trim() || !row.draft.grade.trim() || !split(row.draft.knowledge).length)
      return '请补全学科、年级和知识点。';
    if (split(row.draft.knowledge).length > 20 || split(row.draft.knowledge).some(x => x.length > 80))
      return '每题最多 20 个知识点，每个至多 80 字。';
    if (row.draft.stem.trim().length < 4 && !row.image) return '请填写完整题干（至少 4 字），或保留原题图。';
    if (fields.some(([k,, max]) => row.draft[k].length > max)) return '字段过长，请缩短后再保存。';
    return '';
  }

  async function requestId(text, answer, imageBase64) {
    if (!window.crypto?.subtle) throw Error('浏览器无法校验去重编号，请在 HTTPS 站点重试。');
    const hashes = new Uint8Array(await crypto.subtle.digest('SHA-256',
      new TextEncoder().encode(JSON.stringify(['siyue-workbuddy/v1', text, answer, imageBase64]))));
    hashes[6] = (hashes[6] & 15) | 128;
    hashes[8] = (hashes[8] & 63) | 128;
    const hex = Array.from(hashes.slice(0, 16), n => n.toString(16).padStart(2, '0')).join('');
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }

  function mount(host) {
    if (!host) return;
    let sourceName = '', rows = [], invalid = [], page = 0, busy = false, message = '', error = '', parsed = false, selectionOwner = '';
    host.innerHTML = `
      <h2 class="card-title">导入 WorkBuddy 拆题包</h2>
      <p class="small muted">选择 WorkBuddy 或全能题库生成的拆题 JSON。先核对题干、配图、答案和知识点，再勾选要保存的题；不会写入公共题库。</p>
      <label class="wb-review-file">拆题 JSON 文件 <input type="file" accept=".json,application/json" data-wb-file></label>
      <p class="small" data-wb-notice role="status" aria-live="polite"></p>
      <p class="small" data-wb-error role="alert"></p>
      <div data-wb-list></div>`;
    const list = host.querySelector('[data-wb-list]');
    const input = host.querySelector('[data-wb-file]');
    const ebox = host.querySelector('[data-wb-error]');
    const notice = host.querySelector('[data-wb-notice]');

    function recalc() {
      const selected = rows.filter(row => row.selected && !done(row));
      const available = rows.filter(row => !done(row) && !problem(row));
      const count = selected.filter(row => !problem(row)).length;
      const button = host.querySelector('[data-wb-commit]');
      if (button) {
        button.disabled = busy || !count || count !== selected.length;
        button.textContent = busy ? '正在保存…' : '保存 ' + count + ' 题到我的待确认题库';
      }
      host.querySelector('[data-wb-count]')?.replaceChildren(
        `已选 ${selected.length} 题 · 可保存 ${available.length} 题 · 已保存或存在 ${rows.filter(done).length} 题`);
      notice.textContent = message;
      ebox.textContent = error;
      input.disabled = busy;
    }

    function rowHtml(row) {
      const p = problem(row);
      const details = fields.filter(([key]) => key !== 'stem' && key !== 'answer').map(
        ([key, label, max]) => `<label>${label}<input type="text" data-wb-edit="${key}" maxlength="${max}" value="${esc(row.draft[key])}"></label>`).join('');
      const imgs = images => images.map(({uri, name}) => `<img class="wb-review-figure" src="${esc(uri)}" alt="配图：${esc(name)}" loading="lazy">`).join('');
      return `<article class="wb-review-item" data-wb-row="${row.index}">
        <div class="wb-review-heading">
          <label><input type="checkbox" data-wb-select ${row.selected ? 'checked' : ''} ${(p || busy || done(row)) ? 'disabled' : ''}> 选入第 ${row.index} 题</label>
          <span class="small muted" data-wb-state>${esc(statusText[row.status] || '未选择')}</span>
        </div>
        <div class="wb-review-text" data-wb-stem>${esc(row.draft.stem)}</div>
        ${imgs(row.stemImages)}
        <details><summary>查看答案 / 解析（教师）</summary><div class="wb-review-text" data-wb-answer>${esc(row.draft.answer)}</div>${imgs(row.answerImages)}</details>
        ${row.extraImages.length ? `<details><summary>归属待核的配图</summary>${imgs(row.extraImages)}</details>` : ''}
        ${!row.problem && !done(row) ? `<details><summary>校正题目和分类</summary><fieldset ${busy ? 'disabled' : ''}>
          <label>题干与选项<textarea data-wb-edit="stem" rows="3" maxlength="20000">${esc(row.draft.stem)}</textarea></label>
          <label>答案 / 解析（仅教师）<textarea data-wb-edit="answer" rows="2" maxlength="20000">${esc(row.draft.answer)}</textarea></label>
          <div class="wb-review-grid">${details}</div></fieldset></details>` : ''}
        ${row.questionType || row.chapter ? `<div class="small muted">${esc([row.questionType, row.chapter].filter(Boolean).join(' · '))}</div>` : ''}
        <p class="small wb-review-warning" data-wb-problem>${esc(row.failure || p)}</p>
      </article>`;
    }

    function draw(focusSelector) {
      if (!parsed) { list.replaceChildren(); recalc(); return; }
      const pages = Math.max(1, Math.ceil(rows.length / size));
      list.innerHTML = `
        <p class="small">${esc(sourceName)} · 可预览 ${rows.length} 题 · 格式问题 ${invalid.length} 项</p>
        ${invalid.length ? `<details class="wb-review-problems"><summary>查看格式错误（${invalid.length}）</summary><ul>${
          invalid.map(item => `<li>第 ${item.index} ${item.scope === 'image' ? '个图项' : '题'}：${esc(item.message)}</li>`).join('')
        }</ul></details>` : ''}
        <div class="wb-review-items">${rows.slice(page * size, (page + 1) * size).map(rowHtml).join('')}</div>
        ${pages > 1 ? `<div class="wb-review-actions" aria-label="拆题预览分页">
          <button class="btn btn-sm" type="button" data-wb-page="prev" ${(busy || !page) ? 'disabled' : ''}>上一页</button>
          <span>第 ${page + 1} / ${pages} 页</span>
          <button class="btn btn-sm" type="button" data-wb-page="next" ${(busy || page + 1 >= pages) ? 'disabled' : ''}>下一页</button>
        </div>` : ''}
        <div class="wb-review-actions">
          <span class="small muted" data-wb-count></span>
          <button type="button" class="btn btn-primary" data-wb-commit></button>
          <a class="btn" href="${ownLibrary}">打开题库 → 我的自供题</a>
        </div>`;
      for (const el of list.querySelectorAll('[data-wb-stem], [data-wb-answer]')) {
        const text = el.textContent;
        // Async KaTeX writes must not overwrite live edits in the review form.
        const rendered = document.createElement('span');
        rendered.textContent = text;
        el.replaceChildren(rendered);
        window.MathText?.render(rendered, text);
      }
      recalc();
      if (focusSelector) list.querySelector(focusSelector)?.focus();
    }

    function request(row, id) {
      const tags = {};
      for (const key of ['subject', 'grade', 'edition', 'difficulty']) if (row.draft[key].trim()) tags[key] = [row.draft[key].trim()];
      tags.grade = [normalizeGrade(row.draft.grade)];
      // 现有接口将题干图写入私有对象存储；答案独立于题干，答图不会作为学生卷原图保存。
      return {requestId: id, text: row.draft.stem.trim(), answer: row.draft.answer.trim(),
        knowledgePoints: split(row.draft.knowledge), tags, source: row.draft.source.trim(), imageBase64: row.image?.uri.split(',')[1] || null};
    }

    async function commit() {
      if (busy) return;
      const selected = rows.filter(row => row.selected && !done(row));
      if (!selected.length || selected.some(problem)) return;
      const owner = Real.owner(), token = Real.token();
      if (!owner || !token) {
        error = '请先登录教师账号，再保存；预览内容未上传。';
        recalc();
        return;
      }
      if (selectionOwner && owner !== selectionOwner) {
        error = '账号已切换。请重新选择文件，不会保存到另一个人的题库。';
        recalc();
        return;
      }
      const sameAccount = () => Real.owner() === owner && Real.token() === token;
      selectionOwner = owner;
      busy = true; error = ''; message = '正在校验并保存所选题目…'; draw();
      let saved = 0, repeated = 0, failed = 0;
      try {
        const existing = await Real.call(endpoint);
        if (!Array.isArray(existing)) throw Error('自供题接口没有返回有效题库，未开始写入。');
        const known = new Map(existing.map(q => [q.id, q]));
        for (const row of selected) {
          if (!sameAccount()) throw Error('教师会话已变化，未处理的题目未发送。');
          try {
            const body = request(row, null);
            const id = await requestId(body.text, body.answer, body.imageBase64);
            if (!sameAccount()) throw Error('账号已切换，未发送此题。');
            if (known.has(id)) {
              row.status = known.get(id).confirmed ? 'confirmed' : 'existing'; repeated++;
            } else {
              if (row.image) {
                const img = new Image();
                img.src = row.image.uri;
                try { await img.decode(); } catch (_) { throw Error('原图无法解码，未保存此题。'); }
                if (!sameAccount()) throw Error('账号已切换，未发送此题。');
              }
              const savedRow = await Real.call(endpoint, {method: 'POST', body: {...body, requestId: id}});
              if (savedRow?.id !== id) throw Error('接口未确认保存结果，请按原题重试以检查是否已保存。');
              known.set(id, savedRow);
              row.status = savedRow.confirmed ? 'confirmed' : 'saved'; saved++;
            }
            row.failure = ''; row.selected = false;
          } catch (err) {
            row.status = 'failed'; row.failure = String(err.message || '保存失败').slice(0, 300); failed++;
            if (!sameAccount()) throw err;
          }
        }
      } catch (err) {
        error = String(err.message || '无法保存，请重试').slice(0, 300);
      } finally {
        busy = false;
        message = `本次已保存 ${saved} 题，已存在 ${repeated} 题，失败 ${failed} 题。新保存的题请到「我的自供题」核对并确认后使用。`;
        draw();
      }
    }

    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file || busy) return;
      sourceName = file.name; rows = []; invalid = []; page = 0; parsed = false;
      selectionOwner = Real.owner(); busy = true; error = ''; message = '正在本机读取拆题包…'; draw();
      try {
        const result = await readBundle(file);
        if (Real.owner() !== selectionOwner) throw Error('账号已切换，请重新选择文件。');
        rows = result.rows; invalid = result.invalid; parsed = true;
        message = '仅本机预览，尚未写入题库。请逐题核对后勾选。';
      } catch (err) {
        error = String(err.message || '无法读取拆题包').slice(0, 300);
        message = '';
      } finally { busy = false; draw(); }
    });

    list.addEventListener('click', event => {
      const pageButton = event.target.closest('[data-wb-page]');
      if (pageButton && !busy) {
        page += pageButton.dataset.wbPage === 'prev' ? -1 : 1;
        const direction = page === 0 ? 'next' : page >= Math.ceil(rows.length / size) - 1 ? 'prev' : pageButton.dataset.wbPage;
        draw(`[data-wb-page="${direction}"]`);
      }
      if (event.target.closest('[data-wb-commit]')) void commit();
    });

    list.addEventListener('input', event => {
      if (busy) return;
      const el = event.target;
      const card = el.closest('[data-wb-row]');
      const row = card && rows.find(q => String(q.index) === card.dataset.wbRow);
      if (!row || done(row)) return;
      if (el.matches('[data-wb-select]')) {
        row.selected = el.checked && !problem(row);
        row.status = row.selected ? 'queued' : '';
      }
      const key = el.dataset.wbEdit;
      if (key && !row.problem) {
        row.draft[key] = el.value;
        const text = card.querySelector(`[data-wb-${key}]`);
        if (text) text.textContent = el.value;
        row.failure = '';
      }
      const p = problem(row);
      const check = card.querySelector('[data-wb-select]');
      check.disabled = !!p;
      if (p) { check.checked = false; row.selected = false; row.status = ''; }
      card.querySelector('[data-wb-state]').textContent = statusText[row.status] || '未选择';
      card.querySelector('[data-wb-problem]').textContent = row.failure || p;
      recalc();
    });
  }

  window.WorkBuddyReview = {mount};
})();
