// 글 카드(d/<id>/)에서 진짜 글로 바로 넘어가요. 미리보기 봇은 스크립트를 돌리지 않아서 카드만 읽어요 (meta refresh는 따라가는 봇이 있어서 안 써요)
{
  const id = location.pathname.match(/^\/d\/([a-z0-9-]+)\/(?:index\.html)?$/)?.[1];
  const h = location.hash.match(/^#(h[1-9]\d{0,3})$/)?.[1];   // 제목 주소(#h2)는 글 안의 그 제목으로
  if (id) location.replace(`/#/d/${id}${h ? `/${h}` : ''}`);
}
