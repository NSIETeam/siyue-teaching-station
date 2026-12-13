/* ============ 隐形水印引擎 ============
   参照的开源方案与取舍（调研结论）：
   1) text_blind_watermark（guofei9987，MIT）—— 文本盲水印，用 U+2060 / U+FEFF 两个零宽字符
      表示 0/1，整块插入正文。问题：BOM 会被编辑器当编码声明吞掉、WJ 会抑制断行、整块插入
      一旦被删就全丢、无完整性校验。
   2) blind_watermark（guofei9987，MIT，14.8k star）—— 图片盲水印，DWT-DCT-SVD 频域嵌入，
      可抗裁剪/旋转/JPEG，适合"截图外泄"场景。
   3) 变体选择符（U+FE00–FE0F）方案 —— 每个字符携带 4 bit，容量是零宽空格的 4 倍，且规范要求
      渲染器忽略孤立的选择符，不参与断行与连写，是更干净的载体。
   4) PDF 不可见文本层 —— 用文本渲染模式 Tr 3（PDF 规范里的 invisible text），文字进入内容流
      但不绘制，复制/检索/抽取都能拿到，是文档溯源的标准做法（pdf-lib / pdfcpu / unipdf 均支持）。

   本原型实现了两条失效条件不重叠的通道，均为真实可逆算法（不是模拟效果）：
     A 通道：变体选择符零宽隐写，4bit/字符，帧格式 魔数+版本+长度+载荷+CRC16
     B 通道：半角/全角标点指纹，只改写已有标点不插入字符，用于"不可见字符被清洗"后仍能判定副本身份
   可见低对比度水印（C 通道）在 security.js 里作为威慑层渲染。
*/
window.WM = (function(){
  const VS_BASE=0xFE00, VS_N=16;
  const MAGIC=0xB7, VER=1;
  const CARRIERS=Array.from({length:VS_N},(_,i)=>String.fromCharCode(VS_BASE+i));
  const CARRY_SET=new Set(CARRIERS);

  function enc(str){ return new TextEncoder().encode(str); }
  function dec(buf){ return new TextDecoder().decode(buf); }

  function crc16(data){
    let crc=0xFFFF;
    for(let i=0;i<data.length;i++){
      crc^=data[i];
      for(let b=0;b<8;b++) crc=(crc&1)?((crc>>>1)^0xA001):(crc>>>1);
    }
    return crc&0xFFFF;
  }

  /* ---------- A 通道：变体选择符隐写 ---------- */
  function frame(payload){
    const body=enc(payload);
    const head=[MAGIC,VER,body.length];
    const crc=crc16(Uint8Array.from(head.concat(Array.from(body))));
    return Uint8Array.from(head.concat(Array.from(body),[crc>>8,crc&0xFF]));
  }
  function toCarriers(bytes){
    let out='';
    for(let i=0;i<bytes.length;i++){ out+=CARRIERS[bytes[i]>>4]+CARRIERS[bytes[i]&15]; }
    return out;
  }
  function fromCarriers(text){
    const nib=[];
    for(const ch of text){
      if(CARRY_SET.has(ch)) nib.push(ch.charCodeAt(0)-VS_BASE);
    }
    if(nib.length<2) return null;
    if(nib.length%2) nib.pop();
    const out=new Uint8Array(nib.length/2);
    for(let i=0;i<out.length;i++) out[i]=(nib[2*i]<<4)|nib[2*i+1];
    return out;
  }

  /* 容量：正文字符数决定可携带的字节数（2 个载体字符 = 1 字节，另需 5 字节帧头尾） */
  function capacity(text){ return Math.max(0,Math.floor(Array.from(text).length/2)-5); }

  /* 嵌入：载体字符均匀分散到正文每个字符之后，不放在位置 0（避免被 trim 削掉） */
  function embed(text,payload){
    const carrier=toCarriers(frame(payload));
    const chars=Array.from(text);
    const n=chars.length, m=carrier.length;
    if(n===0) return text;
    if(m>n) return text;                      // 容量不足，原样返回，由调用方提示
    const slots=new Array(n).fill('');
    for(let k=0;k<m;k++){
      let p=Math.floor((k+0.5)*n/m);
      if(p<0) p=0; if(p>=n) p=n-1;
      slots[p]+=carrier[k];
    }
    return chars.map((c,i)=>c+slots[i]).join('');
  }

  function extract(text){
    const data=fromCarriers(text);
    if(!data||data.length<6) return {ok:false,reason:'none'};
    if(data[0]!==MAGIC) return {ok:false,reason:'none'};
    if(data[1]!==VER) return {ok:false,reason:'version'};
    const len=data[2];
    if(data.length<len+5) return {ok:false,reason:'truncated'};
    const want=crc16(data.slice(0,len+3));
    const got=(data[len+3]<<8)|data[len+4];
    if(got!==want) return {ok:false,reason:'crc',expect:want,got};
    return {ok:true,payload:dec(data.slice(3,len+3)),carriers:data.length*2};
  }

  /* 模拟"清洗不可见字符"攻击，用于演示 A 通道失效 */
  function strip(text){
    return Array.from(text).filter(ch=>!CARRY_SET.has(ch)).join('');
  }
  function carrierCount(text){
    let n=0; for(const ch of text) if(CARRY_SET.has(ch)) n++;
    return n;
  }

  /* ---------- B 通道：半角/全角数字指纹 ----------
     选数字而不是标点：中文排版里「，」「：」「；」本身就是全角，与"被改成全角"无法区分；
     而全角数字（U+FF10–FF19）在正文里天然不会出现，读出来就是干净的一位比特。 */
  function isDigit(ch){ return ch>='0'&&ch<='9'; }
  function isFullDigit(code){ return code>=0xFF10&&code<=0xFF19; }
  function fpBits(payload){
    const c=crc16(enc(payload));
    const bits=[];
    for(let i=0;i<6;i++) bits.push((c>>i)&1);
    return bits;
  }
  /* 只改写已有数字，不插入任何字符：剥离不可见字符对它无效 */
  function embedFingerprint(text,payload){
    const bits=fpBits(payload);
    let k=0, marked=0;
    const out=Array.from(text).map(ch=>{
      if(!isDigit(ch)||k>=bits.length) return ch;
      const b=bits[k]; k++;
      if(!b) return ch;
      marked++;
      return String.fromCharCode(ch.charCodeAt(0)+0xFEE0);
    }).join('');
    return {text:out,marked,slots:k};
  }
  /* 读指纹：只回答"这份副本是否被打过标、指纹是否对得上" */
  function readFingerprint(text,payload){
    const bits=[], want=fpBits(payload);
    for(const ch of text){
      const code=ch.charCodeAt(0);
      if(isFullDigit(code)) bits.push(1);
      else if(isDigit(ch)) bits.push(0);
    }
    if(bits.length<want.length) return {ok:false,reason:'insufficient',found:bits.length};
    const got=bits.slice(0,want.length);
    const match=got.every((b,i)=>b===want[i]);
    return {ok:true,match,bits:got.join(''),width:bits.length};
  }

  /* ---------- 自检：嵌入 → 提取 往返 ---------- */
  function selfTest(){
    const sample='本季度教研讲义草稿，仅限内部审阅。营收同比增长 23%，毛利率维持在 41% 左右。本题选自人教版七年级上册第一章有理数，配套课后作业 6 题，满分 120 分，建议用时 45 分钟。';
    const payload='DIST-20261202-0001|王老师';
    const marked=embed(sample,payload);
    const r=extract(marked);
    const fp=embedFingerprint(marked,payload);
    const rf=readFingerprint(fp.text,payload);
    const stripped=strip(fp.text);
    const rStrip=extract(stripped);
    const rfStrip=readFingerprint(stripped,payload);
    return {
      payload, marked, plainLen:Array.from(sample).length,
      carriers:carrierCount(marked)-carrierCount(sample),
      extract:r, fpMarked:fp.marked, fpRead:rf,
      stripExtract:rStrip, stripFpRead:rfStrip,
      ok:r.ok&&r.payload===payload
    };
  }

  return {embed,extract,strip,carrierCount,capacity,
          carriers:function(payload){ return toCarriers(frame(payload)); },
          embedFingerprint,readFingerprint,selfTest,crc16};
})();
