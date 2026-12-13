/* ============ 模型配置（选题模型接入） ============
   老师在这里填一家 OpenAI 兼容的模型服务，自动组讲义时会用它来挑题：
   输入是本讲的模块 / 解法 / 题库候选，输出是选哪几道例题、每道配哪几道练习。
   现在规则匹配已经能出讲义，这一页填好之后就能切到模型挑题（接口由服务端代理，
   浏览器只保存地址、模型名和密钥，不上传到别处）。
*/
(function(){
  const PRESETS=[
    {id:'',       name:'自定义（OpenAI 兼容）', base:'', model:''},
    {id:'mimo',   name:'小米 MiMo（按量付费 · sk-）', base:'https://api.xiaomimimo.com/v1', model:'mimo-v2.6-flash'},
    {id:'mimo-tp',name:'小米 MiMo（Token Plan · tp-）', base:'https://token-plan-cn.xiaomimimo.com/v1', model:'mimo-v2.6-flash'},
    {id:'deepseek', name:'DeepSeek', base:'https://api.deepseek.com/v1', model:'deepseek-chat'},
    {id:'dashscope', name:'通义千问', base:'https://dashscope.aliyuncs.com/compatible-mode/v1', model:'qwen-plus'},
    {id:'openai',  name:'OpenAI', base:'https://api.openai.com/v1', model:'gpt-4o-mini'},
    {id:'ollama',  name:'本地 Ollama', base:'http://127.0.0.1:11434/v1', model:'qwen2.5:14b'}
  ];
  const DEFAULT_PROMPT=
`你在帮一位初中数学教研员组讲义。给你本讲的知识模块、每个模块的候选题目（题号、题干、题型、难度），请按下面的要求挑题：
1. 每个模块先挑例题：由易到难，覆盖本模块的主要解法，不要两道题考同一个点；
2. 每道例题配 N 道练习，练习要比例题略简单或同难度，用于当堂巩固；
3. 讲末再挑 3 道练习题（中等）和 2 道巩固题（偏难），要能综合用到本讲多个模块的解法；
4. 同一讲里不要出现重复或高度相似的题目；
5. 只输出 JSON：{"modules":[{"module":"模块名","examples":[{"qid":"题号","practice":["题号"]}]}],"practice":["题号"],"consolidate":["题号"]}`;

  function cfgOf(){
    const s=(Store.settings()||{}).model||{};
    return Object.assign({
      provider:'', base:'', model:'', key:'', temp:0.3, concurrency:4,
      ex:2, lp:2, practice:3, consolidate:2, prefer:'split', avoidRepeat:true,
      /* 默认开启：模型在服务端跑，密钥不在浏览器；没配好会自动回退规则结构。
         想关就在配置页把「用模型挑题」关掉。 */
      prompt:DEFAULT_PROMPT, useModel:true
    }, s);
  }

  function render(root){
    const c=cfgOf();
    const opt=(v,cur)=>`<option value="${v}" ${v===cur?'selected':''}>${Utils.esc(v||'（未填）')}</option>`;
    root.innerHTML=`
      <div class="page-head between">
        <div class="page-title-wrap">
          <div class="page-title">模型配置</div>
          <div class="page-sub">给「自动组讲义」接一个选题模型；不填也能用，走内置的模块 + 题型规则</div>
        </div>
        <div class="row">
          <button class="btn" id="mTest">测试连接</button>
          <button class="btn btn-primary" id="mSave">保存配置</button>
        </div>
      </div>

      <div class="grid g2" style="align-items:start">
        <div class="card">
          <div class="card-head"><div class="card-title">接入参数</div>
            <span class="state-chip ${c.useModel&&c.base&&c.model?'on':''}" id="mState">${c.useModel&&c.base&&c.model?'模型选题已开启':'当前走规则选题'}</span>
          </div>
          <div class="card-pad">
            <div class="form">
              <div class="field"><label class="label">服务商</label>
                <select class="select" id="mProvider">${PRESETS.map(p=>`<option value="${p.id}" ${p.id===c.provider?'selected':''}>${Utils.esc(p.name)}</option>`).join('')}</select>
              </div>
              <div class="field"><label class="label">接口地址（Base URL）</label>
                <input class="input" id="mBase" value="${Utils.esc(c.base)}" placeholder="https://api.deepseek.com/v1">
              </div>
              <div class="field"><label class="label">模型名称</label>
                <input class="input" id="mModel" value="${Utils.esc(c.model)}" placeholder="deepseek-chat">
              </div>
              <div class="field"><label class="label">API Key</label>
                <input class="input" id="mKey" type="password" value="${Utils.esc(c.key)}" placeholder="sk-…（只存在这台电脑的浏览器里）">
              </div>
              <div class="field-row">
                <div class="field"><label class="label">温度</label><input class="input" id="mTemp" type="number" step="0.1" min="0" max="2" value="${c.temp}"></div>
                <div class="field"><label class="label">并发</label><input class="input" id="mConc" type="number" min="1" max="16" value="${c.concurrency}"></div>
              </div>
              <label class="switch-row"><input type="checkbox" id="mUse" ${c.useModel?'checked':''}><span>用模型挑题（关掉＝继续用规则匹配）</span></label>
            </div>
            <div class="notice small mt16" id="mNotice">密钥在服务端（DATA/llm.json 或环境变量 MIMO_API_KEY），前端不接触 key。勾上「用模型挑题」后，组讲义时按大纲调模型挑题；模型不可用时自动回到规则结构。</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div class="card-title">选题策略</div><div class="card-sub" style="margin-top:0">这些是模型的默认输入，单讲可以在「自动组讲义」里再改</div></div>
          <div class="card-pad">
            <div class="field-row">
              <div class="field"><label class="label">每模块例题</label><input class="input" id="mEx" type="number" min="1" max="8" value="${c.ex}"></div>
              <div class="field"><label class="label">每例题练习</label><input class="input" id="mLp" type="number" min="0" max="4" value="${c.lp}"></div>
            </div>
            <div class="field-row">
              <div class="field"><label class="label">讲末练习题</label><input class="input" id="mPractice" type="number" min="0" max="12" value="${c.practice}"></div>
              <div class="field"><label class="label">讲末巩固题</label><input class="input" id="mConsolidate" type="number" min="0" max="12" value="${c.consolidate}"></div>
            </div>
            <div class="field"><label class="label">优先题源</label>
              <select class="select" id="mPrefer">
                <option value="split" ${c.prefer==='split'?'selected':''}>讲义真题（老师拆分过、带原图）</option>
                <option value="gen" ${c.prefer==='gen'?'selected':''}>生成题（12 万道参数变式）</option>
                <option value="mix" ${c.prefer==='mix'?'selected':''}>混合（真题优先，不够再补生成题）</option>
              </select>
            </div>
            <label class="switch-row"><input type="checkbox" id="mAvoid" ${c.avoidRepeat?'checked':''}><span>同一讲内不出现重复或高度相似题</span></label>
            <div class="field mt16"><label class="label">选题提示词（system）</label>
              <textarea class="input textarea" id="mPrompt" rows="13">${Utils.esc(c.prompt)}</textarea>
            </div>
          </div>
        </div>
      </div>

      <div class="card mt20">
        <div class="card-head"><div class="card-title">接入后的流程</div></div>
        <div class="card-pad">
          <ol class="flow-list">
            <li><b>组讲义</b>选教材版本 → 每讲列出模块与例练结构（例1 练1 练2 例2…）。</li>
            <li><b>挑题</b>把本讲模块的候选池（讲义真题优先）按上面的提示词交给模型，拿回每道例题与它的练习题号。</li>
            <li><b>校验</b>模型给的题号不在候选池、或与已用题重复时自动丢掉并补位，保证每讲结构完整。</li>
            <li><b>进编辑</b>生成的框架直接打开，可继续用右侧「推荐题目」换题、导出 PDF / Word。</li>
          </ol>
        </div>
      </div>
    `;

    Utils.qs('#mProvider').onchange=function(){
      const p=PRESETS.find(x=>x.id===this.value);
      if(!p) return;
      if(p.base) Utils.qs('#mBase').value=p.base;
      if(p.model) Utils.qs('#mModel').value=p.model;
    };
    Utils.qs('#mUse').onchange=function(){
      const on=this.checked && Utils.qs('#mBase').value.trim() && Utils.qs('#mModel').value.trim();
      Utils.qs('#mState').textContent=on?'模型选题已开启':'当前走规则选题';
      Utils.qs('#mState').classList.toggle('on',!!on);
    };
    Utils.qs('#mSave').onclick=function(){
      Store.updateSettings({model:readForm()});
      Utils.toast('模型配置已保存','ok');
      render(root);
    };
    Utils.qs('#mTest').onclick=function(){ test(this, root); };
  }

  function readForm(){
    const v=id=>{ const el=Utils.qs(id); return el?el.value.trim():''; };
    const n=(id,d)=>{ const x=parseInt(v(id),10); return isFinite(x)?x:d; };
    const base=v('#mBase').replace(/\/+$/,'');
    return {
      provider:v('#mProvider'), base:base, model:v('#mModel'), key:v('#mKey'),
      temp:Math.max(0,Math.min(2,parseFloat(v('#mTemp'))||0.3)),
      concurrency:Math.max(1,Math.min(16,n('#mConc',4))),
      ex:Math.max(1,Math.min(8,n('#mEx',2))), lp:Math.max(0,Math.min(4,n('#mLp',2))),
      practice:Math.max(0,Math.min(12,n('#mPractice',3))), consolidate:Math.max(0,Math.min(12,n('#mConsolidate',2))),
      prefer:v('#mPrefer'), avoidRepeat:Utils.qs('#mAvoid').checked,
      prompt:Utils.qs('#mPrompt').value,
      useModel:Utils.qs('#mUse').checked
    };
  }

  /* 测试连接：真发一个最小请求（1 个 token 级别的对话），只用来确认地址/模型/密钥对不对 */
  /* 测试连接：改为问服务端「模型通道是否可用 + 今日还剩多少额度」。
     密钥在服务端（DATA/llm.json 或 MIMO_API_KEY），浏览器这边不再直连第三方接口，
     所以「连接」的含义变成「代理通不通、配额还有没有」——这才是老师真正会遇到的问题。 */
  async function test(btn, root){
    const old=btn.textContent;
    btn.disabled=true; btn.textContent='检查中…';
    const el=Utils.qs('#mNotice');
    try{
      const st=await (window.PickModel?PickModel.status():Promise.resolve({ok:false,error:'页面没加载 pick.js'}));
      if(!st.ok) throw new Error(st.detail||st.error||'服务端模型通道不可用');
      if(!st.hasKey) throw new Error('服务端还没配置模型密钥（DATA/llm.json 或 MIMO_API_KEY）');
      const t=st.today||{};
      Utils.toast('模型通道正常：'+st.model,'ok');
      if(el){
        el.className='notice notice-ok small mt16';
        el.textContent='服务端已接 '+st.model+' · 今日已用 '+(t.calls||0)+' 次 / ¥'+(t.cost||0)
          +' · 剩余 '+(st.limits?st.limits.calls-(t.calls||0):'?')+' 次';
      }
    }catch(err){
      const msg=(err&&err.message)||String(err);
      if(el){ el.className='notice small mt16'; el.textContent='模型通道不可用：'+msg; }
      Utils.toast('检查失败：'+msg.slice(0,40),'err');
    }finally{ btn.disabled=false; btn.textContent=old; }
  }

  Modules.model={render};
})();
