const {contextBridge,ipcRenderer,webUtils}=require('electron');
const invoke=(name,...args)=>ipcRenderer.invoke('handy:'+name,...args);
const subscribe=(name,callback)=>{
  if(typeof callback!=='function')return ()=>{};
  const listener=(_event,data)=>callback(data);ipcRenderer.on('handy:'+name,listener);
  return ()=>ipcRenderer.removeListener('handy:'+name,listener);
};
contextBridge.exposeInMainWorld('handy',{
  bootstrap:()=>invoke('bootstrap'),
  pickFiles:shelf=>invoke('pick-files',shelf),
  importFiles:(files,shelf)=>invoke('import-paths',Array.from(files,file=>webUtils.getPathForFile(file)),shelf),
  importBytes:value=>invoke('import-bytes',value),
  addText:(text,shelf)=>invoke('add-text',text,shelf),
  pin:(id,value)=>invoke('pin',id,value),remove:ids=>invoke('remove',ids),clear:shelf=>invoke('clear',shelf),undo:()=>invoke('undo'),
  copy:id=>invoke('copy',id),export:id=>invoke('export',id),
  prepareDrag:id=>invoke('prepare-drag',id),startDrag:id=>ipcRenderer.send('handy:start-drag',id),
  entryDrag:active=>ipcRenderer.send('handy:entry-drag',active),
  captureNow:()=>invoke('capture-now'),
  settings:patch=>invoke('settings',patch),pickScreenshotFolder:()=>invoke('pick-screenshot-folder'),
  showPanel:shelf=>invoke('show-panel',shelf),hidePanel:()=>invoke('hide-panel'),togglePanel:()=>invoke('toggle-panel'),
  orbPointer:phase=>ipcRenderer.send('handy:orb-pointer',phase),
  showMenu:()=>invoke('menu'),quit:()=>invoke('quit'),
  pathForFile:file=>webUtils.getPathForFile(file),
  onState:callback=>subscribe('state',callback),onStatus:callback=>subscribe('status',callback),
  onOrb:callback=>subscribe('orb',callback),onPanel:callback=>subscribe('panel',callback),
  onMotion:callback=>subscribe('motion',callback),motionEvent:value=>ipcRenderer.send('handy:motion-event',value),
  onError:callback=>subscribe('error',callback),onDragFinished:callback=>subscribe('drag-finished',callback)
});
