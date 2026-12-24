// A transparent sibling only over a terminal, registered only for promises.
// No change to WKWebView, mouse handling, the clipboard or window drag flags.
#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>

typedef void (*Emit)(void *, uint8_t, double, double, const uint8_t *, size_t);
typedef void (*Dispose)(void *);
enum { Hover = 1, Leave, Released, Unreadable };

static BOOL isScreenshot(id<NSDraggingInfo> drag) {
    if (drag.draggingSource || !(drag.draggingSourceOperationMask & NSDragOperationCopy)) return NO;
    NSPasteboard *pb = drag.draggingPasteboard;
    if (pb.pasteboardItems.count != 1 || ![pb.types containsObject:NSPasteboardTypePNG]) return NO;
    NSArray *items = [pb readObjectsForClasses:@[NSFilePromiseReceiver.class] options:@{}];
    NSFilePromiseReceiver *promise = items.firstObject;
    return items.count == 1 && [promise.fileTypes isEqualToArray:@[@"public.png"]];
}

static BOOL completePNG(NSData *data) {
    if (!data.length || data.length > 8 * 1024 * 1024) return NO;
    CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!src) return NO;
    BOOL ok = CGImageSourceGetType(src) && CFEqual(CGImageSourceGetType(src), CFSTR("public.png"))
        && CGImageSourceGetStatus(src) == kCGImageStatusComplete;
    CGImageRef image = ok ? CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)@{
        (id)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
        (id)kCGImageSourceThumbnailMaxPixelSize: @64
    }) : NULL;
    CFRelease(src);
    if (!image) return NO;
    CGImageRelease(image);
    return YES;
}

@interface PlyThumbnailZone : NSView <NSDraggingDestination>
@property(nonatomic,weak) NSView<NSDraggingDestination> *web;
@property(nonatomic) uint32_t key;
@property(nonatomic) void *context;
@property(nonatomic) Emit emit;
@property(nonatomic) Dispose dispose;
@property(nonatomic) BOOL forwarding;
@property(nonatomic) BOOL armed;
@property(nonatomic) NSInteger sequence;
@property(nonatomic) NSTimeInterval lastHint;
@end

@implementation PlyThumbnailZone
- (void)dealloc { if (_context) _dispose(_context); }
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)isAccessibilityElement { return NO; }
- (void)send:(uint8_t)event drag:(id<NSDraggingInfo>)drag data:(NSData *)data {
    NSView *web = self.web;
    if (!self.superview || !web || NSIsEmptyRect(web.bounds)) return;
    NSPoint p = [web convertPoint:drag.draggingLocation fromView:nil];
    double x = (p.x-NSMinX(web.bounds))/NSWidth(web.bounds);
    double y = (p.y-NSMinY(web.bounds))/NSHeight(web.bounds);
    self.emit(self.context, event, x, web.isFlipped ? y : 1-y, data.bytes, data.length);
}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)drag {
    self.armed = isScreenshot(drag);
    self.forwarding = !self.armed;
    if (self.forwarding) return [self.web draggingEntered:drag];
    self.sequence = drag.draggingSequenceNumber;
    self.lastHint = NSProcessInfo.processInfo.systemUptime;
    [self send:Hover drag:drag data:nil];
    return NSDragOperationCopy;
}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)drag {
    if (self.forwarding) return [self.web draggingUpdated:drag];
    if (!self.armed || self.sequence != drag.draggingSequenceNumber) return NSDragOperationNone;
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    if (now - self.lastHint > 0.35) {
        self.lastHint = now;
        [self send:Hover drag:drag data:nil];
    }
    return NSDragOperationCopy;
}
- (void)draggingExited:(id<NSDraggingInfo>)drag {
    if (self.forwarding) [self.web draggingExited:drag];
    if (self.armed) [self send:Leave drag:drag data:nil];
    self.armed = self.forwarding = NO;
}
- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)drag {
    if (self.forwarding) return ![self.web respondsToSelector:_cmd] || [self.web prepareForDragOperation:drag];
    return self.armed && self.sequence == drag.draggingSequenceNumber;
}
- (BOOL)performDragOperation:(id<NSDraggingInfo>)drag {
    if (self.forwarding) return [self.web performDragOperation:drag];
    if (!self.superview || !self.armed || self.sequence != drag.draggingSequenceNumber) return NO;
    self.armed = NO;
    NSData *png = isScreenshot(drag) ? [drag.draggingPasteboard dataForType:NSPasteboardTypePNG] : nil;
    if (!completePNG(png)) { [self send:Unreadable drag:drag data:nil]; return NO; }
    [self send:Released drag:drag data:png];
    return YES;
}
- (void)concludeDragOperation:(id<NSDraggingInfo>)drag {
    if (self.forwarding && [self.web respondsToSelector:_cmd]) [self.web concludeDragOperation:drag];
    self.forwarding = self.armed = NO;
}
@end

// Main thread via Tauri with_webview. Rect is [left, top, right, bottom]
// in fractions of the viewport, independent of display scale and page zoom.
void ply_thumbnail_zone(void *ptr, uint32_t key, const double *rect, void *ctx, Emit emit, Dispose dispose) {
    NSView<NSDraggingDestination> *web = (__bridge NSView<NSDraggingDestination> *)ptr;
    NSView *parent = web.superview;
    for (NSView *view in parent.subviews.copy) {
        if ([view isKindOfClass:PlyThumbnailZone.class] && ((PlyThumbnailZone *)view).key == key) {
            [view unregisterDraggedTypes];
            [view removeFromSuperview];
        }
    }
    if (!rect || !parent || NSIsEmptyRect(web.bounds)) { dispose(ctx); return; }
    CGFloat w = NSWidth(web.bounds), h = NSHeight(web.bounds);
    NSRect area = NSMakeRect(NSMinX(web.bounds) + rect[0]*w,
        NSMinY(web.bounds) + (web.isFlipped ? rect[1] : 1-rect[3])*h,
        (rect[2]-rect[0])*w, (rect[3]-rect[1])*h);
    PlyThumbnailZone *view = [[PlyThumbnailZone alloc] initWithFrame:[web convertRect:area toView:parent]];
    view.key = key;
    view.web = web;
    view.context = ctx;
    view.emit = emit;
    view.dispose = dispose;
    [view registerForDraggedTypes:NSFilePromiseReceiver.readableDraggedTypes];
    [parent addSubview:view positioned:NSWindowAbove relativeTo:web];
}
