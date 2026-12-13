/* ============ 线性图标（SVG） ============
   统一 24×24 视框、1.5px 描边、currentColor，
   与简洁版设计一致：无填充、无彩色、不抢内容。
*/
window.Icons = (function(){
  function svg(inner, extra){
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra?' '+extra:''}>${inner}</svg>`;
  }
  const paths = {
    dashboard:'<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    builder:'<path d="M12 3.2 3.6 7.4 12 11.6l8.4-4.2L12 3.2Z"/><path d="M3.6 12 12 16.2 20.4 12"/><path d="M3.6 16.6 12 20.8l8.4-4.2"/>',
    editor:'<path d="M13 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V9z"/><path d="M13 3.5V9h5.5"/><path d="M8.5 13h7M8.5 16.5h4.5"/>',
    swapper:'<path d="M4 8.5h13"/><path d="m14 5.5 3 3-3 3"/><path d="M20 15.5H7"/><path d="m10 12.5-3 3 3 3"/>',
    library:'<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
    tagger:'<path d="M11.6 3.5H5.8A2.3 2.3 0 0 0 3.5 5.8v5.8c0 .6.2 1.2.7 1.6l7.6 7.6a2.3 2.3 0 0 0 3.2 0l5.2-5.2a2.3 2.3 0 0 0 0-3.2l-7.6-7.6a2.3 2.3 0 0 0-1-.3Z"/><circle cx="8" cy="8" r="1.4"/>',
    security:'<path d="M12 3.2 5 6v5.6c0 4 2.9 7.5 7 9.2 4.1-1.7 7-5.2 7-9.2V6l-7-2.8Z"/><path d="M9.3 12.2l1.9 1.9 3.6-3.7"/>',
    /* 模型配置：一颗主星 + 一颗小星 */
    spark:'<path d="M11 3.6l1.8 4.8 4.8 1.8-4.8 1.8L11 16.8 9.2 12 4.4 10.2 9.2 8.4 11 3.6Z"/><path d="M17.9 14.4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8.8-2.1Z"/>',
    templates:'<rect x="3.5" y="3.5" width="17" height="17" rx="1.5"/><path d="M3.5 9h17"/><path d="M9 9v11.5"/>',
    upload:'<path d="M12 15.8V3.8"/><path d="m7.8 8 4.2-4.2L16.2 8"/><path d="M4 15v4.2A1.8 1.8 0 0 0 5.8 21h12.4a1.8 1.8 0 0 0 1.8-1.8V15"/>',
    filter:'<path d="M4 5.5h16l-6.2 7.3v5.2l-3.6 1.5v-6.7L4 5.5Z"/>',
    graph:'<circle cx="6" cy="7" r="2.2"/><circle cx="18" cy="6.5" r="2.2"/><circle cx="12" cy="17" r="2.2"/><path d="M8 8.2 10.4 15M16.3 8.1 13.7 15.2M8.2 6.7l7.6-.2"/>',
    /* 教研室：讲台前的两位教研员 */
    research:'<circle cx="8.6" cy="8.2" r="2.5"/><path d="M4 19.4c0-2.6 2-4.7 4.6-4.7s4.6 2.1 4.6 4.7"/><circle cx="17.2" cy="9.6" r="1.9"/><path d="M14.7 19.4c0-2.1 1.1-3.7 2.9-4.2"/><path d="M3 19.4h18"/>',
    /* 品牌 / 讲义库 */
    book:'<path d="M12 6.6C10.4 5.3 8.4 4.6 6 4.6H3.6v13.2H6c2.4 0 4.4.7 6 2"/><path d="M12 6.6c1.6-1.3 3.6-2 6-2h2.4v13.2H18c-2.4 0-4.4.7-6 2"/><path d="M12 6.6v13.2"/>',
    shelf:'<path d="M4.4 4.6h4.2v14.8H4.4z"/><path d="M10.6 4.6h4.2v14.8h-4.2z"/><path d="m17.7 5.6 3.3.9-3.3 13.2-3.3-.9z"/>',
    /* 顶栏搜索 / 提示 */
    search:'<circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.6 15.6 4.4 4.4"/>',
    /* 手机上打开侧栏的汉堡按钮 */
    menu:'<path d="M3.8 7h16.4"/><path d="M3.8 12h16.4"/><path d="M3.8 17h16.4"/>',
    /* 换题候选篮：购物车 */
    cart:'<path d="M3 4.2h2.3l2.2 10.5a1.7 1.7 0 0 0 1.7 1.35h8.4a1.7 1.7 0 0 0 1.66-1.33L20.9 7.6H6.1"/><circle cx="9.4" cy="19.3" r="1.25"/><circle cx="17.4" cy="19.3" r="1.25"/>',
    check:'<path d="m5 12.6 4.3 4.3L19 7.2"/>',
    info:'<circle cx="12" cy="12" r="8.4"/><path d="M12 11.2v5.1"/><circle cx="12" cy="8.1" r=".85" fill="currentColor" stroke="none"/>',
    empty:'<rect x="3.5" y="5.5" width="17" height="13" rx="1.5"/><path d="M3.5 10h17"/>'
  };
  function icon(name){
    return svg(paths[name] || paths.empty);
  }
  function fillNav(root){
    (root||document).querySelectorAll('[data-icon]').forEach(function(el){
      const n=el.dataset.icon;
      if(paths[n]) el.innerHTML=svg(paths[n]);
    });
  }
  return {icon, fillNav, has:n=>!!paths[n]};
})();
