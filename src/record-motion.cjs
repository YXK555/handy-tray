'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{spawn}=require('node:child_process');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function recordMotion({BrowserWindow,screen,orbWindow,panelWindow,showPanel,hidePanel,profileDir,motionTimings}){
 const output=path.join(profileDir,'recording');await fs.mkdir(output,{recursive:true});
 const display=screen.getDisplayMatching(panelWindow.getBounds()),p=panelWindow.getBounds(),o=orbWindow.getBounds();
 const crop={x:Math.max(display.bounds.x,Math.min(p.x,o.x)-12),y:Math.max(display.bounds.y,Math.min(p.y,o.y)-12)};
 crop.width=Math.min(display.bounds.x+display.bounds.width,Math.max(p.x+p.width,o.x+o.width)+12)-crop.x;
 crop.height=Math.min(display.bounds.y+display.bounds.height,Math.max(p.y+p.height,o.y+o.height)+12)-crop.y;
 const bg=new BrowserWindow({...crop,show:false,frame:false,focusable:false,skipTaskbar:true,alwaysOnTop:false,webPreferences:{sandbox:true}});
 let capture;
 try{
 await bg.loadURL('data:text/html,<body style="margin:0;background:%23354559;width:100vw;height:100vh"></body>');bg.setAlwaysOnTop(false);bg.showInactive();showPanel();orbWindow.moveTop();await wait(1000);
 const exe=path.join(__dirname,'../.tools/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v9.0.2.exe');
 const origin=screen.dipToScreenPoint({x:crop.x,y:crop.y}),w=Math.round(crop.width*display.scaleFactor),h=Math.round(crop.height*display.scaleFactor);
 capture=spawn(exe,['-hide_banner','-y','-f','gdigrab','-framerate','60','-draw_mouse','0','-offset_x',String(origin.x),'-offset_y',String(origin.y),'-video_size',`${w}x${h}`,'-i','desktop','-t','2.5','-c:v','libx264','-preset','ultrafast','-crf','0','-pix_fmt','yuv444p',path.join(output,'collapse.mkv')],{windowsHide:true});
 let log='';let mark;const started=new Promise(r=>mark=r);capture.stderr.on('data',b=>{log+=b.toString();if(log.includes('Output #0'))mark();});
 const done=new Promise((resolve,reject)=>{capture.on('error',reject);capture.on('exit',code=>code===0?resolve():reject(Error(log)));});
 await Promise.race([started,done]);await wait(450);const closeAt=Date.now();hidePanel();await done;
 await fs.writeFile(path.join(output,'capture.log'),log);await fs.writeFile(path.join(output,'timing.json'),JSON.stringify({closeAt,crop,width:w,height:h,motionTimings},null,2));
 console.log(JSON.stringify({output,closeAt}));
 }finally{if(capture?.exitCode===null)capture.kill();bg.destroy();}
}
module.exports={recordMotion};
