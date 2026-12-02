import sys, pathlib, subprocess, json
root = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(root / '.tools'))
import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageChops, ImageStat
folder = root / sys.argv[1] / 'recording'
exe = imageio_ffmpeg.get_ffmpeg_exe()
subprocess.run([exe, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(folder/'collapse.mkv'), '-fps_mode', 'passthrough', str(folder/'f-%03d.png')], check=True)
frames = sorted(folder.glob('f-*.png'))
areas, colors = [], []
for file in frames:
    im = Image.open(file).convert('RGB')
    r, g, b = im.split()
    areas.append(ImageChops.multiply(r.point(lambda x: 255 if x > 150 else 0), g.point(lambda x: 255 if x > 170 else 0)).histogram()[255])
    colors.append([round(x, 1) for x in ImageStat.Stat(im.crop((420,350,500,430))).mean])
base = sum(areas[:20])/20
report = {'frames':len(frames),'initialArea':base,'maxReappearingAreaRatio':max(areas[i+1]-areas[i] for i in range(20,len(areas)-1))/base,'rgb':colors,'area':areas}
(folder/'analysis.json').write_text(json.dumps(report,indent=2))
print(json.dumps({k:v for k,v in report.items() if k not in ['rgb','area']}))
print(json.dumps(list(enumerate(colors[28:42],29))))
sheet=Image.new('RGB',(1200,660),'white');draw=ImageDraw.Draw(sheet)
for i,n in enumerate(range(28,52)):
    im=Image.open(frames[n-1]);im.thumbnail((150,195));x=i%8*150;y=i//8*220;sheet.paste(im,(x,y+22));draw.text((x+4,y+4),str(n),fill='black')
sheet.save(folder/'contact.png')
