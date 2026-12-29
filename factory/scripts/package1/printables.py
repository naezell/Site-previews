from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import simpleSplit
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderPDF

def label(c,x,y,text,size,width,bold=False,color='#18352e'):
    face='Helvetica-Bold' if bold else 'Helvetica'
    while c.stringWidth(text,face,size)>width and size>7:
        size-=.25
    c.setFillColor(color)
    c.setFont(face,size)
    c.drawString(x,y,text)

def paragraph(c,x,y,text,width,size=11):
    for line in simpleSplit(text,'Helvetica',size,width):
        label(c,x,y,line,size,width)
        y-=size+4
    return y

def guide(file,name,location,contact,ink,info):
    service,title,brief,steps,tip=info
    c=Canvas(str(file),pagesize=(612,792),invariant=1)
    c.setTitle(title+' | '+name)
    c.setAuthor(name)
    c.setFillColor(ink)
    c.rect(0,643,612,149,fill=1,stroke=0)
    label(c,42,749,name,18,528,True,'white')
    label(c,42,714,service.upper()+'    /    '+location.upper(),10,528,True,'white')
    label(c,42,668,title,32,528,True,'white')
    for i,(heading,body) in enumerate(steps):
        y=599-89*i
        c.setStrokeColor(ink)
        c.rect(43,y-1,14,14)
        label(c,74,y,heading,16,495,True,ink)
        assert paragraph(c,74,y-21,body,480)>=y-70
    c.setFillColor('#edf1ec')
    c.roundRect(42,188,528,99,10,fill=1,stroke=0)
    label(c,60,261,'COMPARE ESTIMATES',10,480,True,ink)
    assert paragraph(c,60,239,tip,483,12)>=190
    label(c,42,155,'Notes for your call',13,528,True,ink)
    c.setStrokeColor('#a1b2b0')
    for y in [128,102]:c.line(42,y,570,y)
    label(c,42,62,name,14,528,True,ink)
    label(c,42,40,contact,11,528)
    c.save()

def card(file,name,location,url,ink):
    c=Canvas(str(file),pagesize=(612,792),invariant=1)
    c.setTitle(name+' | Review cards')
    for x in (42,312):
        for y in (54,288,522):
            c.setStrokeColor('#cccccc')
            c.rect(x,y,258,216)
            label(c,x+14,y+188,name,13,230,True,ink)
            label(c,x+14,y+170,location,10,230)
            qr=QrCodeWidget(url,barWidth=122,barHeight=122,barBorder=4)
            drawing=Drawing(122,122)
            drawing.add(qr)
            renderPDF.draw(drawing,c,x+68,y+42)
            label(c,x+14,y+31,'How did we do?',13,230,True,ink)
            label(c,x+14,y+14,'Scan to share your experience on Google.',10,230)
    c.save()
