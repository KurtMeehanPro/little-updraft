#import <AppKit/AppKit.h>
#import <JavaScriptCore/JavaScriptCore.h>
#import <WebKit/WebKit.h>
static NSString *base, *qa;
static void die(NSString *msg){fprintf(stderr,"%s\n",msg.UTF8String); exit(1);}
static NSString *argPath(NSString *name) {
   NSString *path=[name isAbsolutePath]?name:[qa stringByAppendingPathComponent:name];
   path=path.stringByStandardizingPath.stringByResolvingSymlinksInPath;
   if(![path hasPrefix:[qa stringByAppendingString:@"/"]])die(@"Inputs and outputs must stay inside qa/");
   return path;
}
static NSString *readScript(const char *path) {
   if(!strcmp(path,"-"))return @"";
   NSError *err=nil;
   NSString *result=[NSString stringWithContentsOfFile:argPath(@(path)) encoding:NSUTF8StringEncoding error:&err];
   if(!result)die(err.description);
   return result;
}
static BOOL approved(NSURLRequest *req){
  NSURL *u=req.URL;
  return [req.HTTPMethod isEqual:@"GET"] && [u.scheme isEqual:@"http"] && [u.host isEqual:@"localhost"] && u.port.integerValue==47838 && !u.user && !u.password;
}
@interface DiskOnly:NSURLProtocol @end
@implementation DiskOnly
+ (BOOL)canInitWithRequest:(NSURLRequest*)req{return YES;}
+ (NSURLRequest*)canonicalRequestForRequest:(NSURLRequest*)req{return req;}
- (void)stopLoading{}
- (void)startLoading{
    NSURLRequest *r=self.request; NSURL *u=r.URL;
    NSDictionary *mime=@{@"js":@"application/javascript",@"mjs":@"application/javascript",@"css":@"text/css",@"png":@"image/png",@"svg":@"image/svg+xml",@"webp":@"image/webp",@"jpg":@"image/jpeg",@"jpeg":@"image/jpeg",@"avif":@"image/avif",@"html":@"text/html"};
    NSString *type=mime[u.pathExtension.lowercaseString];
    NSString *file=[base stringByAppendingPathComponent:u.path].stringByStandardizingPath.stringByResolvingSymlinksInPath;
    BOOL safe=approved(r) && type && [file hasPrefix:[base stringByAppendingString:@"/"]] && ![u.lastPathComponent isEqual:@"analytics-live.js"] && ![u.lastPathComponent isEqual:@"analytics-km.js"];
    NSData *bytes=safe?[NSData dataWithContentsOfFile:file]:nil;
    if(!bytes) {
       fprintf(stderr,"Blocked or missing asset: %s\n",u.path.UTF8String);
       [self.client URLProtocol:self didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorResourceUnavailable userInfo:nil]];
       return;
    }
    if([type isEqual:@"text/html"]){
       NSString *html=[[NSString alloc]initWithData:bytes encoding:NSUTF8StringEncoding];
       html=[html stringByReplacingOccurrencesOfString:@"<head>" withString:@"<head><meta http-equiv=\"x-dns-prefetch-control\" content=\"off\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';script-src 'self';style-src 'self';img-src 'self' data:;connect-src 'none';base-uri 'none';form-action 'none'\">"];
       NSRegularExpression *live=[NSRegularExpression regularExpressionWithPattern:@"<script[^>]*analytics-(?:live|km)\\.js[^>]*>\\s*</script>" options:NSRegularExpressionCaseInsensitive error:nil];
       html=[live stringByReplacingMatchesInString:html options:0 range:NSMakeRange(0,html.length) withTemplate:@""];
       bytes=[html dataUsingEncoding:NSUTF8StringEncoding];
    }
    if(getenv("TRACE"))fprintf(stderr,"Disk asset %s\n",u.path.UTF8String);
    NSHTTPURLResponse *res=[[NSHTTPURLResponse alloc]initWithURL:u statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:@{@"Content-Type":type,@"Cache-Control":@"no-store",@"Content-Security-Policy":@"default-src 'none';script-src 'self';style-src 'self';img-src 'self' data:;connect-src 'none';base-uri 'none';form-action 'none'"}];
    [self.client URLProtocol:self didReceiveResponse:res cacheStoragePolicy:NSURLCacheStorageNotAllowed];
    [self.client URLProtocol:self didLoadData:bytes];
    [self.client URLProtocolDidFinishLoading:self];
}
@end

@interface Driver:NSObject<WebResourceLoadDelegate,WebFrameLoadDelegate>
@property(nonatomic,strong) WebView *web;
@property(nonatomic,strong) NSString *pre,*check,*output;
@property(nonatomic) int delay;
@end
@implementation Driver
-(NSURLRequest*)webView:(WebView*)sender resource:(id)ident willSendRequest:(NSURLRequest*)req redirectResponse:(NSURLResponse*)redirect fromDataSource:(WebDataSource*)dataSource{
  if(approved(req))return req;
  fprintf(stderr,"Denied external request\n");return nil;
}
-(void)webView:(WebView*)w didClearWindowObject:(WebScriptObject*)wo forFrame:(WebFrame*)f {
  if(f!=w.mainFrame)return;
  JSContext *ctx=f.javaScriptContext;
  ctx.exceptionHandler=^(JSContext *ctx, JSValue *ex){die([NSString stringWithFormat:@"JavaScript: %@\n%@",ex,ex[@"stack"]]);};
  [ctx evaluateScript:@"(()=>{"
     "window.qaErrors=[];"
     "Object.defineProperty(document,'hidden',{configurable:true,writable:true,value:false});Object.defineProperty(document,'visibilityState',{configurable:true,writable:true,value:'visible'});"
     "addEventListener('error',e=>qaErrors.push(String(e.message || e.target?.src || 'resource failed')+' '+(e.filename||'')+':'+(e.lineno||0)),true);"
     "addEventListener('unhandledrejection',e=>qaErrors.push(String(e.reason)));"
     "let next=0;const pending=new Map();"
     "window.requestAnimationFrame=f=>{pending.set(++next,f);return next};"
     "window.cancelAnimationFrame=k=>pending.delete(k);"
     "window.frameCount=()=>pending.size;"
     "window.stepFrame=t=>{const keys=[...pending.keys()];for(const k of keys){const cb=pending.get(k);pending.delete(k);if(cb)cb(t)}return keys.length};"
     "window.fetch=()=>{throw Error('Network disabled')};"
     "navigator.sendBeacon=()=>false;"
     "Object.defineProperty(window,'LittleUpdraftSend',{value:undefined,writable:false,configurable:false});"
     "})();"];
  [ctx evaluateScript:self.pre];
}
-(void)webView:(WebView*)w didFinishLoadForFrame:(WebFrame*)f{
  if(f!=w.mainFrame)return;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_MSEC*self.delay),dispatch_get_main_queue(),^{
     JSContext *ctx=f.javaScriptContext;
     JSValue *v=[ctx evaluateScript:self.check];
     ctx[@"qaResult"]=v;
     JSValue *out=[ctx evaluateScript:@"JSON.stringify({result:qaResult,errors:qaErrors,pending:frameCount(),href:location.href,insaneEnabled:!document.getElementById('insane')?.disabled})"];
     printf("%s\n",out.toString.UTF8String);
     if(self.output){
        JSValue *rgba=[ctx evaluateScript:@"(()=>{const g=document.getElementById('game');return g.getContext('2d').getImageData(0,0,g.width,g.height)})()"];
        int w=[rgba[@"width"] toInt32], h=[rgba[@"height"] toInt32];
        NSBitmapImageRep *pixels=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:w pixelsHigh:h bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bitmapFormat:NSBitmapFormatAlphaNonpremultiplied bytesPerRow:w*4 bitsPerPixel:32];
        JSValue *arr=rgba[@"data"];
        uint8_t *target=pixels.bitmapData;
        JSGlobalContextRef native=ctx.JSGlobalContextRef;
        JSObjectRef typed=JSValueToObject(native,arr.JSValueRef,NULL);
        if(!typed || !target || JSObjectGetTypedArrayByteLength(native,typed,NULL)!=4*w*h)die(@"Canvas capture failed");
        void *source=JSObjectGetTypedArrayBytesPtr(native,typed,NULL);
        if(!source)die(@"No pixel data");
        memcpy(target,source,4*w*h);
        NSData *png=[pixels representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if(![png writeToFile:self.output atomically:YES])die(@"PNG write failed");
     }
     exit(([ctx[@"qaErrors"][@"length"] toInt32] || v.isUndefined || v.isNull)?2:0);
  });
}
-(void)webView:(WebView*)w didFailProvisionalLoadWithError:(NSError*)e forFrame:(WebFrame*)f{die(e.description);}
-(void)webView:(WebView*)w didFailLoadWithError:(NSError*)e forFrame:(WebFrame*)f{die(e.description);}
@end
static Driver *driver;
int main(int argc,char **argv){
 @autoreleasepool {
   if(argc<4||argc>5)die(@"Usage: ./play pre.js check.js game.png [delay_ms], '-' skips an item");
   qa=[NSFileManager.defaultManager currentDirectoryPath].stringByResolvingSymlinksInPath;
   NSString *root=NSProcessInfo.processInfo.environment[@"LITTLE_UPDRAFT_TEST_ROOT"];
   if(!root.length)die(@"Test source directory not set");
   base=root.stringByStandardizingPath.stringByResolvingSymlinksInPath;
   NSApplication *app=[NSApplication sharedApplication];[app setActivationPolicy:NSApplicationActivationPolicyProhibited];
   if(![NSURLProtocol registerClass:DiskOnly.class])die(@"Could not register offline adapter");
   driver=[Driver new];driver.pre=readScript(argv[1]);driver.check=readScript(argv[2]);driver.delay=argc>4?atoi(argv[4]):600;
   if(strcmp(argv[3],"-"))driver.output=argPath(@(argv[3]));
   driver.web=[[WebView alloc]initWithFrame:NSMakeRect(0,0,460,990) frameName:nil groupName:nil];
   WebPreferences *prefs=[[WebPreferences alloc]initWithIdentifier:@"localQA"];
   prefs.autosaves=NO;prefs.privateBrowsingEnabled=YES;prefs.plugInsEnabled=NO;prefs.javaScriptEnabled=YES;prefs.javaScriptCanOpenWindowsAutomatically=NO;
   driver.web.preferences=prefs;driver.web.frameLoadDelegate=driver;driver.web.resourceLoadDelegate=driver;
   [driver.web.mainFrame loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"http://localhost:47838/index.html"]]];
   dispatch_after(dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC*25),dispatch_get_main_queue(),^{die(@"Timed out");});
   [app run];
 }
 return 1;
}
