"""Render cover.html to a PNG in a WebKit view that is never on a display.

Usage, from the repository root: .venv/bin/python docs/brand/link-preview/render.py docs/brand/link-preview/cover.html cover@2x.png
The result is 2400 x 1260; the site uses it scaled to 1200 x 630 as website/images/cover.png.
"""
import sys, time
import AppKit, Foundation, WebKit
app=AppKit.NSApplication.sharedApplication();app.setActivationPolicy_(AppKit.NSApplicationActivationPolicyAccessory)
W,H=1200,630
window=AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(((-6000,-6000),(W,H)),AppKit.NSWindowStyleMaskBorderless,AppKit.NSBackingStoreBuffered,False)
view=WebKit.WKWebView.alloc().initWithFrame_(((0,0),(W,H)))
try:view._setWindowOcclusionDetectionEnabled_(False)
except Exception:pass
window.setContentView_(view);window.orderBack_(None)
assert window.screen() is None,'the window must stay off every display'
def pump(s=.05):Foundation.NSRunLoop.currentRunLoop().runUntilDate_(Foundation.NSDate.dateWithTimeIntervalSinceNow_(s))
for source,target in zip(sys.argv[1::2],sys.argv[2::2]):
    url=Foundation.NSURL.fileURLWithPath_(source)
    view.loadFileURL_allowingReadAccessToURL_(url,url.URLByDeletingLastPathComponent())
    for _ in range(200):
        pump(.05)
        if not view.isLoading():break
    done=[]
    view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler_("await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode().catch(()=>0)));return [...document.fonts].length+' '+getComputedStyle(document.querySelector('.serif')||document.body).fontFamily",None,None,WebKit.WKContentWorld.pageWorld(),lambda v,e:done.append((v,e)))
    end=time.time()+15
    while not done and time.time()<end:pump(.02)
    pump(.4);box=[];configuration=WebKit.WKSnapshotConfiguration.alloc().init();configuration.setSnapshotWidth_(W)
    view.takeSnapshotWithConfiguration_completionHandler_(configuration,lambda image,error:box.append(image))
    end=time.time()+15
    while not box and time.time()<end:pump(.02)
    rep=AppKit.NSBitmapImageRep.imageRepWithData_(box[0].TIFFRepresentation())
    rep.representationUsingType_properties_(AppKit.NSBitmapImageFileTypePNG,None).writeToFile_atomically_(target,True)
    print(target.rsplit('/',1)[-1],rep.pixelsWide(),'x',rep.pixelsHigh(),done[0][0] if done else '')
