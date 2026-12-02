'use strict';
const {app,BrowserWindow,protocol,net,ipcMain,screen,nativeImage,clipboard,ClipboardItem,dialog,Tray,Menu,globalShortcut}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {mkdirSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const {TrayStore,MAX_FILE_BYTES}=require('./store.cjs');
const {createCollectors,discoverScreenshotFolders}=require('./collectors.cjs');
const {createPanelVisibility}=require('./panel-visibility.cjs');
const {createPanelAnimator}=require('./panel-animator.cjs');
const {createPanelAutoHide}=require('./panel-auto-hide.cjs');
const geometry=require('./window-geometry.cjs');
const {resolveAsset,isTrusted,validateImport}=require('./access.cjs');

app.setName('Handy Tray');
const customProfile=process.argv.find(arg=>arg.startsWith('--user-data-dir='))?.slice(16);
const smokeMode=process.argv.includes('--smoke-test')||process.argv.includes('--smoke-window')||process.argv.includes('--record-motion');
if(smokeMode&&!customProfile)throw Error('集成检查必须指定独立的 --user-data-dir');
const profileDir=customProfile?path.resolve(customProfile):path.join(app.getPath('appData'),'HandyTray');
mkdirSync(path.join(profileDir,'session'),{recursive:true});
app.setPath('userData',profileDir);
app.setPath('sessionData',path.join(profileDir,'session'));
protocol.registerSchemesAsPrivileged([{scheme:'handy',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const ownsInstance=app.requestSingleInstanceLock();
if(!ownsInstance)app.quit();

let orbWindow,panelWindow,motionWindow,systemTray,store,collectors,point,actual,animation,hoverTimer,drag=null;
let exiting=false,panelVisible=false,hover=false,focusVisible=false,nativeDragging=false,hoverLeftAt=0;
let settings,uiReady=false,settingsQueue=Promise.resolve();
let panelVisibility,panelAutoHide,nativeInteractionDepth=0,rendererDragging=false;
const dragReady=new Map();
const motionTimings=[];
const uiRoot=path.join(__dirname,'../ui');
const appIcon=()=>nativeImage.createFromPath(path.join(uiRoot,'assets/pig-user-transparent.png'));
const windows=()=>[orbWindow,panelWindow].filter(Boolean);
const displayForPoint=()=>screen.getAllDisplays().find(d=>d.id===point?.displayId)||screen.getPrimaryDisplay();
const send=(channel,value)=>windows().forEach(win=>{if(!win.isDestroyed()&&!win.webContents.isLoadingMainFrame())win.webContents.send('handy:'+channel,value);});
const fail=error=>send('error',error?.message||String(error));
function snapshot(){const value=store.snapshot();return {...value,entries:value.entries.map(entry=>({...entry,...(entry.kind==='image'?{previewUrl:'handy://app/content/'+entry.id}:{})}))};}
function orbState(){return {settings,moving:!!drag?.moved,edge:point?.edge};}
function placeOrb(position){actual={x:position.x,y:position.y};orbWindow.setBounds(geometry.orbBounds(actual,settings.size));}
function animateOrb(target,immediate=false){
  clearInterval(animation);animation=null;
  if(immediate||!actual){placeOrb(target);return;}
  if(Math.abs(actual.x-target.x)+Math.abs(actual.y-target.y)<.5)return;
  const from={...actual},start=Date.now();
  animation=setInterval(()=>{const t=Math.min(1,(Date.now()-start)/360),ease=1-Math.pow(1-t,3);placeOrb({x:from.x+(target.x-from.x)*ease,y:from.y+(target.y-from.y)*ease});if(t===1){clearInterval(animation);animation=null;}},16);
}
let revealed=true;
function reveal(value,immediate=false){if(revealed===value&&!immediate)return;revealed=value;animateOrb(value?point:geometry.hiddenPosition(point,displayForPoint(),settings.size),immediate);}
function positionPanel(){panelWindow.setBounds(geometry.panelBounds(point,settings.size,displayForPoint(),{width:432,height:640}));}
function showPanel(shelf){
  panelAutoHide?.cancel();panelVisibility.show(shelf);
}
function hidePanel(){panelAutoHide?.cancel();panelVisibility.hide();}
function togglePanel(){panelVisibility.isOpen()?hidePanel():showPanel();}
async function withNativeDialog(open){
  nativeInteractionDepth++;panelAutoHide?.cancel();
  try{return await open();}finally{nativeInteractionDepth--;panelAutoHide?.blur();}
}
function savePosition(){return store.saveSettings({position:{displayId:point.displayId,xRatio:point.xRatio,yRatio:point.yRatio,edge:point.edge}});}
function resetPosition(){
  const display=screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  point=geometry.restore(null,display,settings.size);reveal(true,true);savePosition().catch(fail);send('orb',orbState());
}
function pollHover(){
  if(!orbWindow||orbWindow.isDestroyed()||!point)return;
  if(drag)return;
  const cursor=screen.getCursorScreenPoint(),hidden=geometry.hiddenPosition(point,displayForPoint(),settings.size),pad=7;
  const x=Math.min(point.x,hidden.x)-pad,y=Math.min(point.y,hidden.y)-pad;
  const right=Math.max(point.x,hidden.x)+settings.size+pad,bottom=Math.max(point.y,hidden.y)+settings.size+pad;
  const next=cursor.x>=x&&cursor.x<=right&&cursor.y>=y&&cursor.y<=bottom;
  if(hover&&!next)hoverLeftAt=Date.now();hover=next;
  if(hover||panelWindow.isVisible()||focusVisible||nativeDragging||!point.edge)reveal(true);
  else if(Date.now()-hoverLeftAt>220)reveal(false);
}
function pointer(phase){
  if(phase==='focus'){focusVisible=true;reveal(true);return;}
  if(phase==='blur'){focusVisible=false;return;}
  if(phase==='down'){
    panelAutoHide?.cancel();
    reveal(true);drag={cursor:screen.getCursorScreenPoint(),origin:{...point},moved:false};return;
  }
  if(!drag)return;
  if(phase==='move'){
    const cursor=screen.getCursorScreenPoint(),dx=cursor.x-drag.cursor.x,dy=cursor.y-drag.cursor.y;
    if(!drag.moved&&Math.hypot(dx,dy)<5)return;
    if(!drag.moved){
      clearInterval(animation);animation=null;
      drag.origin={...point,x:actual.x-dx,y:actual.y-dy};
      drag.moved=true;hidePanel();
    }
    point={...point,x:drag.origin.x+dx,y:drag.origin.y+dy,edge:null,displayId:screen.getDisplayNearestPoint(cursor).id};
    placeOrb(point);send('orb',orbState());return;
  }
  if(phase==='up'||phase==='cancel'){
    const moved=drag.moved;drag=null;
    if(moved){point=geometry.snap(point,displayForPoint(),settings.size);revealed=true;animateOrb(point);savePosition().catch(fail);}
    else if(phase==='up')togglePanel();
    send('orb',orbState());hoverLeftAt=Date.now();
    panelAutoHide?.blur();
  }
}
function buildMenu(){return Menu.buildFromTemplate([
  {label:'打开随手托盘',click:()=>showPanel()},
  {label:'找回悬浮球',click:resetPosition},{type:'separator'},
  {label:'自动记录剪贴板',type:'checkbox',checked:settings.clipboardEnabled,click:item=>updateSettings({clipboardEnabled:item.checked}).catch(fail)},
  {label:'自动收集截图',type:'checkbox',checked:settings.screenshotsEnabled,click:item=>updateSettings({screenshotsEnabled:item.checked}).catch(fail)},
  {type:'separator'},{label:'退出',click:()=>app.quit()}
]);}
function refreshMenu(){systemTray?.setContextMenu(buildMenu());}
function updateSettings(patch){
  const job=settingsQueue.then(async()=>{
    if(Object.hasOwn(patch,'launchAtLogin')&&!app.isPackaged&&patch.launchAtLogin)throw Error('开机启动请在安装后的桌面版中设置');
    const before=settings;
    await store.saveSettings(patch);settings=store.snapshot().settings;
    if(['clipboardEnabled','screenshotsEnabled','screenshotFolders'].some(key=>Object.hasOwn(patch,key)))await collectors.configure(settings);
    if(Object.hasOwn(patch,'launchAtLogin'))app.setLoginItemSettings({openAtLogin:settings.launchAtLogin,path:process.execPath});
    if(Object.hasOwn(patch,'autoHideOnBlur'))panelAutoHide?.cancel();
    if(before.size!==settings.size){point=geometry.restore({...point},displayForPoint(),settings.size);reveal(true,true);if(panelVisible)positionPanel();}
    send('orb',orbState());refreshMenu();return snapshot();
  });settingsQueue=job.catch(()=>{});return job;
}
function trusted(event){if(exiting)throw Error('程序正在退出');if(!isTrusted(event,windows()))throw Error('无效的窗口请求');}
function handle(name,fn){ipcMain.handle('handy:'+name,async(event,...args)=>{trusted(event);return fn(...args);});}
function prepareDrag(id){
  store.get(id);
  if(!dragReady.has(id))dragReady.set(id,store.stageDrag(id).catch(error=>{dragReady.delete(id);throw error;}));
  return dragReady.get(id);
}
function registerIPC(){
  handle('bootstrap',()=>({...snapshot(),status:collectors.status(),version:app.getVersion(),packaged:app.isPackaged,orb:orbState()}));
  handle('pick-files',async shelf=>{validateImport([],shelf);const chosen=await withNativeDialog(()=>dialog.showOpenDialog(panelWindow,{title:'添加到托盘',properties:['openFile','multiSelections'],...(shelf==='screenshots'?{filters:[{name:'图片',extensions:['png','jpg','jpeg','webp','gif','bmp']}]}:{})}));if(!chosen.canceled)return store.importPaths(validateImport(chosen.filePaths,shelf),shelf,{source:'manual'});});
  handle('import-paths',async(paths,shelf)=>{if(nativeDragging)return [];try{return await store.importPaths(validateImport(paths,shelf),shelf,{source:'drop'});}catch(error){fail(error);throw error;}});
  handle('import-bytes',value=>{
    if(!value||!(value.bytes instanceof ArrayBuffer)&&!ArrayBuffer.isView(value.bytes))throw Error('文件内容无效');
    if(value.bytes.byteLength>MAX_FILE_BYTES)throw Error('单个文件不能超过 100 MB');
    validateImport([],value.shelf);return store.addBuffer(Buffer.from(value.bytes),{name:value.name,mime:value.mime,shelf:value.shelf,source:'paste'});
  });
  handle('add-text',(text,shelf)=>store.addText(text,shelf,{source:'manual'}));
  handle('pin',(id,value)=>store.setPinned(id,value));handle('remove',ids=>store.remove(ids));
  handle('clear',shelf=>store.clear(shelf));handle('undo',()=>store.undo());
  handle('copy',async id=>{
    const entry=store.get(id);
    await collectors.suppressNext(async()=>{
      if(entry.kind==='text'||entry.kind==='link')await clipboard.writeText(entry.text);
      else if(entry.kind==='image'){
        const image=nativeImage.createFromPath(store.filePath(id));if(image.isEmpty())throw Error('这张图片暂时无法复制，请拖出或导出');
        await clipboard.write([new ClipboardItem({'image/png':new Blob([image.toPNG()],{type:'image/png'})})]);
      }else throw Error('文件请直接拖出，或使用导出');
    });return true;
  });
  handle('export',async id=>{
    const entry=store.get(id),result=await withNativeDialog(()=>dialog.showSaveDialog(panelWindow,{defaultPath:entry.name,title:'导出'}));
    if(result.canceled||!result.filePath)return false;
    if(entry.kind==='text'||entry.kind==='link')await fs.writeFile(result.filePath,entry.text,'utf8');else await fs.copyFile(store.filePath(id),result.filePath);
    return true;
  });
  handle('prepare-drag',async id=>{await prepareDrag(id);return true;});
  ipcMain.on('handy:entry-drag',(event,active)=>{
    try{
      trusted(event);if(event.sender!==panelWindow.webContents||typeof active!=='boolean')return;
      rendererDragging=active;
      if(active)panelAutoHide?.cancel();else panelAutoHide?.blur();
    }catch(error){fail(error);}
  });
  ipcMain.on('handy:start-drag',async(event,id)=>{
    try{
      trusted(event);nativeDragging=true;panelAutoHide?.cancel();const entry=store.get(id),file=await prepareDrag(id);
      const icon=entry.kind==='image'?nativeImage.createFromPath(file):appIcon();
      event.sender.startDrag({file,icon:(icon.isEmpty()?appIcon():icon).resize({width:48,height:48})});
    }catch(error){fail(error);}finally{nativeDragging=false;dragReady.delete(id);send('drag-finished',{id});hoverLeftAt=Date.now();panelAutoHide?.blur();}
  });
  handle('capture-now',()=>collectors.captureNow());
  handle('settings',patch=>{
    if(patch?.screenshotFolders&&(!Array.isArray(patch.screenshotFolders)||patch.screenshotFolders.some(folder=>!settings.screenshotFolders.includes(folder))))throw Error('请通过文件夹选择器添加截图目录');
    return updateSettings(patch);
  });
  handle('pick-screenshot-folder',async()=>{
    const result=await withNativeDialog(()=>dialog.showOpenDialog(panelWindow,{title:'自动收集此文件夹的新截图',properties:['openDirectory']}));
    if(!result.canceled)return updateSettings({screenshotFolders:[...new Set([...settings.screenshotFolders,...result.filePaths])]});
  });
  handle('show-panel',shelf=>showPanel(shelf));handle('hide-panel',hidePanel);handle('toggle-panel',togglePanel);
  handle('menu',()=>{
    nativeInteractionDepth++;panelAutoHide?.cancel();
    try{buildMenu().popup({window:orbWindow,callback:()=>{nativeInteractionDepth--;panelAutoHide?.blur();}});}
    catch(error){nativeInteractionDepth--;panelAutoHide?.blur();throw error;}
  });handle('quit',()=>app.quit());
  ipcMain.on('handy:orb-pointer',(event,phase)=>{try{trusted(event);if(event.sender===orbWindow.webContents)pointer(phase);}catch(error){fail(error);}});
}
function createWindow(name,bounds){
  const win=new BrowserWindow({...bounds,title:name==='orb'?'随手托盘悬浮球':'随手托盘',show:false,frame:false,transparent:true,backgroundColor:'#00000000',resizable:false,movable:name==='panel',focusable:name!=='motion',maximizable:false,skipTaskbar:true,alwaysOnTop:true,hasShadow:false,roundedCorners:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,backgroundThrottling:false}});
  win.setMenu(null);win.setAlwaysOnTop(true,'floating');
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(event,url)=>{if(url!=='handy://app/'+name+'.html')event.preventDefault();});
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  win.on('close',event=>{if(!exiting){event.preventDefault();if(name==='panel')hidePanel();}});
  return win;
}
async function start(){
  store=new TrayStore(path.join(profileDir,'library'),{onChange:()=>{if(uiReady){settings=store.snapshot().settings;send('state',snapshot());}}});
  await store.load();settings=store.snapshot().settings;
  const firstRun=!(await fs.stat(path.join(profileDir,'initialized')).catch(()=>null));
  if(firstRun){
    const folders=await discoverScreenshotFolders(app.getPath('pictures'));
    await store.saveSettings({screenshotFolders:folders,...(smokeMode?{clipboardEnabled:false,screenshotsEnabled:false}:{})});
    settings=store.snapshot().settings;await fs.writeFile(path.join(profileDir,'initialized'),'1');
  }
  const display=screen.getAllDisplays().find(d=>d.id===settings.position?.displayId)||screen.getPrimaryDisplay();
  point=geometry.restore(settings.position,display,settings.size);
  protocol.handle('handy',async request=>{
    try{
      const url=new URL(request.url);
      if(url.hostname!=='app')return new Response('Not found',{status:404});
      if(url.pathname.startsWith('/content/')){
        const id=url.pathname.slice(9),entry=store.get(id);
        if(entry.kind!=='image')return new Response('Not found',{status:404});
        return net.fetch(pathToFileURL(store.filePath(id)).toString());
      }
      return net.fetch(pathToFileURL(resolveAsset(uiRoot,request.url)).toString());
    }catch{return new Response('Not found',{status:404});}
  });
  orbWindow=createWindow('orb',geometry.orbBounds(point,settings.size));
  panelWindow=createWindow('panel',geometry.panelBounds(point,settings.size,display,{width:432,height:640}));
  motionWindow=createWindow('motion',panelWindow.getBounds());
  const panelAnimator=createPanelAnimator({panelWindow,motionWindow,ipcMain,
    onTrace:smokeMode?event=>motionTimings.push(event):undefined,
    getOrbBounds:()=>{const bounds=orbWindow.getBounds();return {x:bounds.x+10,y:bounds.y+10,width:bounds.width-20,height:bounds.height-20};}
  });
  panelVisibility=createPanelVisibility({window:panelWindow,
    animator:panelAnimator,
    onOpening:({wasVisible})=>{reveal(true);if(!wasVisible)positionPanel();},
    onChange:value=>{panelVisible=value.open;if(value.phase==='hidden')hoverLeftAt=Date.now();send('panel',value);}
  });
  panelAutoHide=createPanelAutoHide({
    isEnabled:()=>settings.autoHideOnBlur,
    isOpen:()=>panelVisibility.isOpen(),
    isProtected:()=>nativeInteractionDepth>0||nativeDragging||rendererDragging||!!drag,
    isFocused:()=>panelWindow.isFocused()||orbWindow.isFocused(),
    hide:hidePanel
  });
  panelWindow.on('blur',()=>panelAutoHide.blur());
  panelWindow.on('focus',()=>panelAutoHide.cancel());
  orbWindow.on('focus',()=>panelAutoHide.cancel());
  orbWindow.on('blur',()=>panelAutoHide.blur());
  collectors=createCollectors({clipboard,store,picturesPath:app.getPath('pictures'),onStatus:value=>send('status',value)});
  registerIPC();
  await Promise.all([orbWindow.loadURL('handy://app/orb.html'),panelWindow.loadURL('handy://app/panel.html'),motionWindow.loadURL('handy://app/motion.html')]);
  uiReady=true;actual={x:point.x,y:point.y};motionWindow.showInactive();orbWindow.showInactive();
  systemTray=new Tray(appIcon().resize({width:24,height:24}));systemTray.setToolTip('随手托盘');refreshMenu();systemTray.on('click',togglePanel);
  globalShortcut.register('Alt+Shift+Space',togglePanel);
  hoverTimer=setInterval(pollHover,32);hoverLeftAt=Date.now();
  for(const event of ['display-added','display-removed','display-metrics-changed'])screen.on(event,()=>{
    point=geometry.restore(point,displayForPoint(),settings.size);reveal(true,true);if(panelVisible)positionPanel();savePosition().catch(fail);
  });
  await collectors.start(smokeMode?{...settings,clipboardEnabled:false,screenshotsEnabled:false}:settings);send('state',snapshot());send('orb',orbState());
  if(!smokeMode&&(firstRun||process.argv.includes('--show')))showPanel();
  if(process.argv.includes('--record-motion')){
    clearInterval(hoverTimer);reveal(true,true);
    await require('./record-motion.cjs').recordMotion({BrowserWindow,screen,orbWindow,panelWindow,showPanel,hidePanel,profileDir,motionTimings});
    app.quit();return;
  }
  if(process.argv.includes('--smoke-window')){
    clearInterval(hoverTimer);reveal(true,true);
    const result=await require('./window-smoke.cjs').runWindowSmoke({BrowserWindow,store,orbWindow,panelWindow,motionWindow,panelVisibility,panelAutoHide,showPanel,hidePanel,togglePanel,profileDir,motionTimings});
    process.exitCode=result.ok?0:1;app.quit();
  }
  if(process.argv.includes('--smoke-test')){
    clearInterval(hoverTimer);reveal(true,true);
    const result=await require('./smoke.cjs').runSmoke({app,clipboard,ClipboardItem,store,collectors,orbWindow,panelWindow,profileDir});
    process.exitCode=result.ok?0:1;app.quit();
  }
}
app.on('second-instance',()=>{if(uiReady)showPanel();});
app.on('window-all-closed',()=>{});
app.on('before-quit',event=>{
  if(exiting)return;event.preventDefault();exiting=true;
  clearInterval(animation);clearInterval(hoverTimer);globalShortcut.unregisterAll();
  panelAutoHide?.dispose();panelVisibility?.dispose();
  Promise.resolve(settingsQueue).then(()=>collectors?.stop()).then(()=>store?.flush()).catch(error=>console.error('退出保存失败:',error.message)).finally(()=>{systemTray?.destroy();app.exit(process.exitCode||0);});
});
if(ownsInstance)app.whenReady().then(start).catch(error=>{if(smokeMode)console.error('诊断失败',error);else dialog.showErrorBox('随手托盘启动失败',error?.message||String(error));process.exitCode=1;app.quit();});
