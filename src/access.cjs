const path=require('node:path');
function resolveAsset(root,address){
  const url=new URL(address);
  if(url.protocol!=='handy:'||url.hostname!=='app')throw Error('无效资源');
  const name=decodeURIComponent(url.pathname);
  if(/[\\\0:]/.test(name)||name.split('/').includes('..'))throw Error('无效资源路径');
  const resolved=path.resolve(root,'.'+name),relative=path.relative(root,resolved);
  if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('资源越界');
  return resolved;
}
function isTrusted(event,windows){
  return windows.some(win=>win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&['handy://app/orb.html','handy://app/panel.html'].includes(event.senderFrame?.url));
}
function validateImport(paths,shelf){
  if(!['files','screenshots','clipboard'].includes(shelf)||!Array.isArray(paths)||paths.length>200||paths.some(file=>typeof file!=='string'||!path.isAbsolute(file)||file.includes('\0')))throw Error('导入参数无效');
  return [...new Set(paths)];
}
module.exports={resolveAsset,isTrusted,validateImport};
