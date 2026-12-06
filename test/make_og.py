from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1200, 630
img = Image.new('RGB', (W, H), '#050a14')
d = ImageDraw.Draw(img)

for y in range(H):
    t = y / H
    r = int(5 + 10 * t); g = int(10 + 18 * t); b = int(20 + 30 * t)
    d.line([(0, y), (W, y)], fill=(r, g, b))

glow = Image.new('L', (W, H), 0)
gd = ImageDraw.Draw(glow)
gd.ellipse([-320, -330, 720, 360], fill=90)
glow = glow.filter(ImageFilter.GaussianBlur(160))
img = Image.composite(Image.new('RGB', (W, H), '#6b4b16'), img, glow.point(lambda v: int(v * 0.75)))
d = ImageDraw.Draw(img)

glow2 = Image.new('L', (W, H), 0)
gd2 = ImageDraw.Draw(glow2)
gd2.ellipse([760, 330, 1420, 900], fill=80)
glow2 = glow2.filter(ImageFilter.GaussianBlur(150))
img = Image.composite(Image.new('RGB', (W, H), '#5a121a'), img, glow2.point(lambda v: int(v * 0.7)))
d = ImageDraw.Draw(img)

F = '/workspace/assets/fonts/'
f_eb = ImageFont.truetype(F + 'Pretendard-ExtraBold.otf', 66)
f_b = ImageFont.truetype(F + 'Pretendard-Bold.otf', 50)
f_m = ImageFont.truetype(F + 'Pretendard-Medium.otf', 27)
f_s = ImageFont.truetype(F + 'Pretendard-Bold.otf', 22)
f_tag = ImageFont.truetype(F + 'Pretendard-Bold.otf', 25)
f_won = ImageFont.truetype(F + 'Pretendard-ExtraBold.otf', 210)

d.text((968, 92), '₩', font=f_won, fill=(56, 48, 33))

d.rounded_rectangle([80, 78, 326, 120], radius=21, fill=(255, 77, 90))
d.text((102, 87), 'D-25 · 2026 귀속', font=f_s, fill='#ffffff')

d.text((80, 158), '13월의 월급인 줄 알았는데', font=f_b, fill='#ffffff')
d.text((80, 228), '세금 폭탄?', font=f_eb, fill='#ff4d5a')

d.text((80, 340), '12월 31일 지나면 1원도 못 돌려받습니다', font=f_m, fill='#ffd9a8')

d.line([(80, 410), (1120, 410)], fill=(224, 180, 92, 90), width=2)

d.text((80, 442), '2026 연말정산 환급 시뮬레이터', font=f_tag, fill='#f2e6cd')
d.text((80, 486), '총급여·카드·월세·연금 넣고 3초 계산 · 5장 리포트 3,900원', font=f_s, fill='#93a2ba')

d.rounded_rectangle([80, 548, 342, 596], radius=24, fill=None, outline=(224, 180, 92), width=2)
d.text((102, 556), '무료 계산 · D-25', font=f_s, fill='#e0b45c')

img.save('og-image.png', optimize=True)
print('saved', img.size)
