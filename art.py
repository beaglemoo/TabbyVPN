from PIL import Image, ImageDraw
from pathlib import Path
im = Image.new('RGBA',(512,512))
d = ImageDraw.Draw(im)
navy='#123649'
mint='#87f1cb'
d.rounded_rectangle((0,0,511,511),125,navy)
d.polygon([(63,274),(73,65),(186,147),(326,147),(439,65),(449,274),(395,366),(256,454),(117,366)],mint)
for x in [148,364]:
    d.ellipse((x-28,237,x+28,306),navy)
for x in [207,256,305]:
    d.line((x,144,x,184 if x!=256 else 210),navy,22)
d.polygon([(219,324),(293,324),(256,362)],navy)
for size in (16,32,48,128):
    im.resize((size,size),Image.Resampling.LANCZOS).save(Path('extension')/f'{size}.png')
