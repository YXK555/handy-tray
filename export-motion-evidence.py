import sys,pathlib,subprocess,json
root=pathlib.Path(__file__).resolve().parent
sys.path.insert(0,str(root/'.tools'))
import imageio_ffmpeg
from PIL import Image,ImageDraw
out=root/'diagnostics/0.1.6';out.mkdir(parents=True,exist_ok=True)
sheet=Image.new('RGB',(1200,570),'white');draw=ImageDraw.Draw(sheet)
for row,name in enumerate(['.test-profile-record-015-real','.test-profile-record-016-present']):
    folder=root/name/'recording';label='BEFORE' if row==0 else 'AFTER'
    for col,n in enumerate(range(32,38)):
        im=Image.open(folder/f'f-{n:03d}.png');im.thumbnail((200,250));x=col*200;y=row*285;sheet.paste(im,(x,y+28));draw.text((x+5,y+8),f'{label} frame {n} / {(n-1)/60:.3f}s',fill='black')
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-hide_banner','-loglevel','error','-y','-i',str(folder/'collapse.mkv'),'-c:v','libx264','-preset','fast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(out/(label.lower()+'.mp4'))],check=True)
sheet.save(out/'comparison.png')
reports=[]
for name in ['.test-profile-record-016-present','.test-profile-record-016-present-b','.test-profile-record-016-present-c']:
    report=json.loads((root/name/'recording/analysis.json').read_text());reports.append({'source':name,**report})
(out/'frame-analysis.json').write_text(json.dumps(reports,indent=2))
print(str(out))
