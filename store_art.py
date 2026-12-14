from PIL import Image, ImageDraw, ImageFont

navy = '#123649'
mint = '#87f1cb'
logo = Image.open('extension/128.png')
def font(size, bold=False):
    return ImageFont.truetype('segoeuib.ttf' if bold else 'segoeui.ttf',size)

tile = Image.new('RGB',(440,280),navy)
draw = ImageDraw.Draw(tile)
tile.paste(logo,(156,30),logo)
draw.text((220,190),'TabbyVPN',font=font(51,True),fill='white',anchor='mm')
tile.save('dist/tile.png')

listing = Image.new('RGB',(1280,800),navy)
draw = ImageDraw.Draw(listing)
listing.paste(logo,(62,100),logo)
draw.text((82,235),'TabbyVPN',font=font(36,True),fill=mint)
draw.multiline_text((82,310),'Choose a Mullvad\nexit for each site.',font=font(62,True),fill='white',spacing=3)
draw.multiline_text((85,532),'Open pages in your current Chrome window.\nWindows x64 companion and Mullvad required.',font=font(26),fill='white',spacing=9)
popup = Image.open('dist/example.png').convert('RGB')
popup = popup.copy()
popup.thumbnail((460,736),Image.Resampling.LANCZOS)
x,y = 950-popup.width//2,(800-popup.height)//2
draw.rounded_rectangle((x-4,y-4,x+popup.width+3,y+popup.height+3),5,fill=mint)
listing.paste(popup,(x,y))
listing.save('dist/listing.png')
