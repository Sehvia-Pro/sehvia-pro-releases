from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output'/'pdf'/'SehVia-Brillenpass-Referenz-3.13.0.pdf'
OUT.parent.mkdir(parents=True,exist_ok=True)
W,H=A4
CARD_W,CARD_H=85.6*mm,53.98*mm
LEFT,TOP,GAP_X,GAP_Y=16*mm,25*mm,6.8*mm,5*mm
MINT=(114/255,220/255,193/255); GRAY=(91/255,91/255,91/255); PALE=(238/255,242/255,241/255)
logo=ImageReader(str(ROOT/'browser_test_merge_31042'/'sehvia-logo-transparent.png'))
qr=ImageReader(str(ROOT/'browser_test_merge_31042'/'sehvia-website-qr.png'))
records=[]
for i in range(24):
    records.append(dict(order=f'313{i+1:02d}',name=('Alexandra-Maria von Beispielhausen' if i%3==0 else f'Referenzkunde {i+1}'),customer=f'K-{3000+i}',lens=('optovision ColorMatic X multifokal 1.67 UV mit Premium-Hartschicht und Entspiegelung' if i%2==0 else "O'Clever Digital Arbeitsplatzglas 1.6 UV 420")))

def fit(c,text,max_width,size,min_size=3.2):
    while size>min_size and c.stringWidth(text,'Helvetica',size)>max_width:size-=.2
    return size

def front(c,x,y,r):
    c.setStrokeColorRGB(*GRAY);c.setLineWidth(.28*mm);c.rect(x,y,CARD_W,CARD_H,stroke=1,fill=0)
    c.setFillColorRGB(*MINT);c.rect(x,y+CARD_H-1.55*mm,CARD_W,1.55*mm,stroke=0,fill=1)
    c.drawImage(logo,x+2.4*mm,y+CARD_H-8.7*mm,28*mm,7*mm,mask='auto',preserveAspectRatio=True)
    c.setFillColorRGB(*GRAY);c.setFont('Helvetica-Bold',7.4);c.drawRightString(x+CARD_W-2.4*mm,y+CARD_H-5.2*mm,'BRILLENPASS')
    c.setFont('Helvetica',3.5);c.drawRightString(x+CARD_W-2.4*mm,y+CARD_H-7.2*mm,'Auftrag '+r['order'])
    py=y+CARD_H-16.8*mm;c.setFillColorRGB(*PALE);c.roundRect(x+2.4*mm,py,CARD_W-4.8*mm,7.4*mm,.8*mm,stroke=0,fill=1)
    c.setFillColorRGB(*GRAY);c.setFont('Helvetica-Bold',fit(c,r['name'],46*mm,6.4,4.2));c.drawString(x+4*mm,py+4.4*mm,r['name'])
    c.setFont('Helvetica',3.2);c.drawString(x+4*mm,py+1.7*mm,f"Kunden-Nr. {r['customer']} - 31.08.2026 - Berater: Jennifer Gruhne")
    tx=x+2.4*mm;ty=y+16.2*mm;tw=CARD_W-4.8*mm;th=14.9*mm
    cols=[.09,.16,.16,.15,.16,.14,.14]; headers=['Auge','Sph','Cyl','Achse','Add','PD','H']
    cx=tx;c.setLineWidth(.18*mm)
    for j,p in enumerate(cols):
        cw=tw*p;c.setFillColorRGB(*(MINT if j==0 else GRAY));c.rect(cx,ty+th-3.7*mm,cw,3.7*mm,stroke=1,fill=1);c.setFillColorRGB(*(GRAY if j==0 else (1,1,1)));c.setFont('Helvetica-Bold',3.45);c.drawCentredString(cx+cw/2,ty+th-2.5*mm,headers[j]);cx+=cw
    rows=[['R','+2,00','-1,00','167','+3,00','30,5','27'],['L','+1,50','-0,75','84','+3,00','31','26']]
    for ri,row in enumerate(rows):
        cx=tx;rh=(th-3.7*mm)/2;ry=ty+(1-ri)*rh
        for j,p in enumerate(cols):
            cw=tw*p;c.setFillColorRGB(*(MINT if j==0 else (1,1,1)));c.rect(cx,ry,cw,rh,stroke=1,fill=1);c.setFillColorRGB(*GRAY);c.setFont('Helvetica-Bold' if j==0 else 'Helvetica',4);c.drawCentredString(cx+cw/2,ry+rh/2-1.3,row[j]);cx+=cw
    c.setFillColorRGB(1,1,1);c.rect(x+2.4*mm,y+4.8*mm,CARD_W-4.8*mm,10.4*mm,stroke=1,fill=1)
    c.setFillColorRGB(*GRAY);c.setFont('Helvetica-Bold',3.4);c.drawString(x+3.4*mm,y+12.6*mm,'FASSUNG');c.drawString(x+34*mm,y+12.6*mm,'GLÄSER')
    c.setFont('Helvetica',3.8);c.drawString(x+3.4*mm,y+9.7*mm,'Bolon - BJ7086 - B30 - 51-20')
    c.setFont('Helvetica',fit(c,r['lens'],CARD_W-38*mm,3.8,2.7));c.drawString(x+34*mm,y+9.7*mm,r['lens'])
    c.setFont('Helvetica',3.1);c.drawString(x+2.4*mm,y+1.8*mm,'Ausgestellt: 31.08.2026');c.drawRightString(x+CARD_W-2.4*mm,y+1.8*mm,'0176 / 215 44 200 - sehvia.com')

def back(c,x,y,r):
    c.setFillColorRGB(*MINT);c.setStrokeColorRGB(10/255,93/255,86/255);c.rect(x,y,CARD_W,CARD_H,stroke=1,fill=1)
    c.setFillColorRGB(1,1,1);c.rect(x,y+34.98*mm,CARD_W,19*mm,stroke=0,fill=1)
    c.drawImage(logo,x+47*mm,y+37*mm,31*mm,14*mm,mask='auto',preserveAspectRatio=True)
    c.setFillColorRGB(*PALE);c.roundRect(x+3*mm,y+38*mm,39*mm,12*mm,1.5*mm,stroke=0,fill=1)
    c.setFillColorRGB(*GRAY);c.setFont('Helvetica-Bold',5);c.drawString(x+5*mm,y+47*mm,'www.sehvia.com');c.drawString(x+5*mm,y+44*mm,'kontakt@sehvia.com');c.drawString(x+5*mm,y+41*mm,'Papiermühlstraße 10A - 04299 Leipzig')
    c.setFont('Helvetica-Bold',6);c.setFillColorRGB(7/255,92/255,85/255);c.drawString(x+3*mm,y+29*mm,'SehVia - für Ihren klaren Blick')
    c.setFont('Helvetica',4.8);c.drawString(x+3*mm,y+25.5*mm,'Augeninnendruckmessung');c.drawString(x+3*mm,y+22.5*mm,'Netzhautscreening und Sehtest');c.drawString(x+3*mm,y+19.5*mm,'Brillenberatung und Verkauf');c.drawString(x+3*mm,y+16.5*mm,'Mobiler Service und Reparaturen')
    c.drawImage(qr,x+63*mm,y+10*mm,13*mm,13*mm,preserveAspectRatio=True)
    c.setFont('Helvetica-Bold',4);c.drawCentredString(x+69.5*mm,y+7.5*mm,'SehVia.com')

c=canvas.Canvas(str(OUT),pagesize=A4,pageCompression=1)
for start in range(0,len(records),8):
    group=records[start:start+8]
    for renderer in (front,back):
        for i,r in enumerate(group):
            col=i%2;row=i//2;x=LEFT+col*(CARD_W+GAP_X);y=H-TOP-CARD_H-row*(CARD_H+GAP_Y);renderer(c,x,y,r)
        c.showPage()
c.save()
print(OUT)
