// Shows and controls the screen of one running simulator, without the Simulator app.
//
//   ios-simulator-bridge <developer directory> <device UDID>
//
// CoWork compiles this file on the person's Mac with their own Xcode, on first use, and starts it
// for as long as a phone screen is open. It reads one JSON object per line on standard input:
//
//   {"do":"size","side":1400}      make pictures at most this many pixels long
//   {"do":"frame"}                 send one picture when the screen next differs from the last one
//                                  sent
//   {"do":"touch","phase":"down","points":[[0.5,0.9]]}   phases: down, move, up. One or two
//                                  fingers, from 0 to 1 on the screen as the phone holds it
//   {"do":"keys","keys":[[4,2]]}   HID usage and modifier bits (1 command, 2 shift)
//   {"do":"button","name":"home"}  or "lock"
//   {"do":"turn"}                  a quarter turn, and back the next time
//   {"do":"picture"}               one full-size PNG, upright
//
// and writes messages on standard output: a 4-byte big-endian length, one letter and the content.
//
//   e  a JSON event: ready, off, error (with a code), or notice
//   f  one byte with the screen's orientation, then a JPEG of the screen as the phone holds it
//   p  a PNG
//
// Xcode's frameworks for this are private, so every class, method and function is looked up before
// it is used. When one is missing, the program says so ("unsupported") instead of crashing.
#import <CoreGraphics/CoreGraphics.h>
#import <CoreImage/CoreImage.h>
#import <Foundation/Foundation.h>
#import <IOSurface/IOSurfaceObjC.h>
#import <ImageIO/ImageIO.h>
#import <dlfcn.h>
#import <mach/mach.h>
#import <mach/mach_time.h>

// What the private objects answer. Nothing implements this; it only gives the calls their types.
@protocol SimulatorParts <NSObject>
+ (id)sharedServiceContextForDeveloperDir:(NSString *)path error:(NSError **)error;
- (id)defaultDeviceSetWithError:(NSError **)error;
- (NSArray *)devices;
- (NSUUID *)UDID;
- (unsigned long long)state;
- (id)io;
- (NSArray *)ioPorts;
- (id)descriptor;
- (void)enumerateScreensWithCompletionQueue:(dispatch_queue_t)queue completionHandler:(id)handler;
- (id)screenProperties;
- (unsigned)screenType;
- (unsigned)uiOrientation;
- (void)registerScreenCallbacksWithUUID:(NSUUID *)uuid
                          callbackQueue:(dispatch_queue_t)queue
                          frameCallback:(id)frame
                surfacesChangedCallback:(id)surfaces
              propertiesChangedCallback:(id)properties;
- (mach_port_t)lookup:(NSString *)name error:(NSError **)error;
- (id)initWithDevice:(id)device error:(NSError **)error;
- (void)sendWithMessage:(void *)message
           freeWhenDone:(BOOL)freeWhenDone
        completionQueue:(dispatch_queue_t)queue
             completion:(id)completion;
@end

typedef void *(*TouchMessage)(CGPoint *, CGPoint *, uint32_t, uint64_t, CGSize, uint32_t);
typedef void *(*ButtonMessage)(uint32_t, uint32_t, uint32_t);
typedef void *(*KeyMessage)(uint32_t, uint32_t);

enum { StateBooted = 3 };
enum { TouchTarget = 0x32, ButtonTarget = 0x33 };
enum { TouchDown = 1, TouchUp = 2, TouchMove = 6 };
enum { Press = 1, Release = 2 };
enum { OrientationPortrait = 1 };
enum { EdgeNone = 0, EdgeTop = 1, EdgeLeft = 2, EdgeBottom = 3, EdgeRight = 4 };
// The phone turned to its side, in the numbers of UIDeviceOrientation.
enum { DevicePortrait = 1, DeviceOnItsSide = 3 };

static const double kFrameGap = 1.0 / 30.0;
// The simulator drops a move that follows another in less than one of its own frames.
static const double kTouchGap = 0.017;
static const double kKeyGap = 0.008;
static const NSUInteger kMaxLine = 1024 * 1024;

static dispatch_queue_t gOutput;  // writes, one message at a time
static dispatch_queue_t gScreen;  // the surface, its orientation and what was sent of it
static dispatch_queue_t gInput;   // touches, keys and buttons, in order

static IOSurface *gWhole;    // the full rectangle
static IOSurface *gVisible;  // the same with the corners and the camera cut out
static uint8_t gOrientation = OrientationPortrait;
static BOOL gChanged = YES;
static NSUInteger gWanted;
static NSUInteger gSide = 1400;
static double gLastFrame;
static BOOL gFrameTimer;

static id<SimulatorParts> gDevice;
static id<SimulatorParts> gInputClient;
static TouchMessage gTouch;
static ButtonMessage gButton;
static KeyMessage gKey;
static BOOL gOnItsSide;

static double Now(void) {
  return CFAbsoluteTimeGetCurrent();
}

#pragma mark - Output

static void WriteAll(const void *bytes, size_t length) {
  const uint8_t *next = bytes;
  while (length > 0) {
    ssize_t written = write(STDOUT_FILENO, next, length);
    if (written < 0 && errno == EINTR) continue;
    // Nobody reads any more: CoWork closed the view or is gone.
    if (written <= 0) _exit(0);
    next += written;
    length -= (size_t)written;
  }
}

static void Send(char kind, const uint8_t *prefix, size_t prefixLength, NSData *content) {
  dispatch_sync(gOutput, ^{
    uint32_t size = htonl((uint32_t)(1 + prefixLength + content.length));
    WriteAll(&size, sizeof size);
    WriteAll(&kind, 1);
    if (prefixLength) WriteAll(prefix, prefixLength);
    WriteAll(content.bytes, content.length);
  });
}

static void SendEvent(NSDictionary *event) {
  Send('e', NULL, 0, [NSJSONSerialization dataWithJSONObject:event options:0 error:nil]);
}

static void Fail(NSString *code, NSString *message) __attribute__((noreturn));
static void Fail(NSString *code, NSString *message) {
  SendEvent(@{@"event" : @"error", @"code" : code, @"message" : message ?: @""});
  _exit(1);
}

/// Stops with a clear answer when this Xcode does not have what the view is made of.
static void Need(BOOL found, NSString *what) {
  if (!found) Fail(@"unsupported", [NSString stringWithFormat:@"Missing in this Xcode: %@", what]);
}

static id NeedMethod(id object, SEL selector) {
  Need([object respondsToSelector:selector], NSStringFromSelector(selector));
  return object;
}

#pragma mark - Pictures

static CIContext *Pictures(void) {
  static CIContext *context;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    context = [CIContext contextWithOptions:@{kCIContextCacheIntermediates : @NO}];
  });
  return context;
}

static CGColorSpaceRef Colors(void) {
  static CGColorSpaceRef space;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  });
  return space;
}

/// On gScreen. Sends the newest picture if one is wanted and the screen changed. A picture that
/// was overtaken before anyone asked for it is never made.
static void SendFrameIfWanted(void) {
  if (!gWanted || !gChanged || !gVisible || gFrameTimer) return;
  double wait = gLastFrame + kFrameGap - Now();
  if (wait > 0.001) {
    gFrameTimer = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(wait * NSEC_PER_SEC)), gScreen, ^{
      gFrameTimer = NO;
      SendFrameIfWanted();
    });
    return;
  }
  @autoreleasepool {
    gChanged = NO;
    gLastFrame = Now();
    CIImage *image = [CIImage imageWithIOSurface:(__bridge IOSurfaceRef)gVisible];
    double scale = gSide / MAX(image.extent.size.width, image.extent.size.height);
    if (scale < 1)
      image = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)
                        highQualityDownsample:YES];
    NSData *jpeg = [Pictures()
        JPEGRepresentationOfImage:image
                       colorSpace:Colors()
                          options:@{
                            (__bridge id)kCGImageDestinationLossyCompressionQuality : @0.82
                          }];
    if (!jpeg.length) return;
    gWanted -= 1;
    Send('f', &gOrientation, 1, jpeg);
  }
}

/// How the picture has to be turned to stand upright. The numbers are the simulator's own.
static CGImagePropertyOrientation Upright(uint8_t orientation) {
  switch (orientation) {
    case 2:
      return kCGImagePropertyOrientationDown;
    case 3:
      return kCGImagePropertyOrientationRight;
    case 4:
      return kCGImagePropertyOrientationLeft;
    default:
      return kCGImagePropertyOrientationUp;
  }
}

/// On gScreen.
static void SendPicture(void) {
  @autoreleasepool {
    NSData *png;
    if (gWhole) {
      CIImage *image = [[CIImage imageWithIOSurface:(__bridge IOSurfaceRef)gWhole]
          imageByApplyingCGOrientation:Upright(gOrientation)];
      png = [Pictures() PNGRepresentationOfImage:image
                                          format:kCIFormatRGBA8
                                      colorSpace:Colors()
                                         options:@{}];
    }
    Send('p', NULL, 0, png ?: [NSData data]);
  }
}

#pragma mark - Input

/// On gInput. Holds the next message back until the simulator is ready for it.
static void WaitSinceLast(double gap) {
  static double last;
  double wait = last + gap - Now();
  if (wait > 0) usleep((useconds_t)(wait * 1e6));
  last = Now();
}

static void SendInput(void *message) {
  if (!message) return;
  [gInputClient sendWithMessage:message
                   freeWhenDone:YES
                completionQueue:gInput
                     completion:^(NSError *error) {
                       if (error)
                         SendEvent(@{@"event" : @"notice", @"message" : error.localizedDescription});
                     }];
}

static double Unit(id value) {
  double number = [value isKindOfClass:NSNumber.class] ? [value doubleValue] : 0;
  return isfinite(number) ? MIN(MAX(number, 0), 1) : 0;
}

/// A drag that begins at the lower edge of what the person sees goes to the system (home, recent
/// apps) and not to the app. Which side of the phone that is depends on how it is held.
static uint32_t SystemEdge(CGPoint finger) {
  static const double kReach = 0.985;
  switch (gOrientation) {
    case 1:
      return finger.y > kReach ? EdgeBottom : EdgeNone;
    case 2:
      return finger.y < 1 - kReach ? EdgeTop : EdgeNone;
    case 3:
      return finger.x > kReach ? EdgeRight : EdgeNone;
    case 4:
      return finger.x < 1 - kReach ? EdgeLeft : EdgeNone;
    default:
      return EdgeNone;
  }
}

static void Touch(uint64_t type, NSArray *points) {
  static uint32_t edge;
  CGPoint finger[2];
  NSUInteger count = MIN(points.count, 2);
  if (!count) return;
  for (NSUInteger i = 0; i < count; i++) {
    NSArray *point = [points[i] isKindOfClass:NSArray.class] ? points[i] : nil;
    if (point.count < 2) return;
    finger[i] = CGPointMake(Unit(point[0]), Unit(point[1]));
  }
  if (type == TouchDown) edge = count == 1 ? SystemEdge(finger[0]) : EdgeNone;
  WaitSinceLast(kTouchGap);
  SendInput(gTouch(&finger[0], count > 1 ? &finger[1] : NULL, TouchTarget, type, CGSizeMake(1, 1),
                   edge));
}

/// The move that waits for its turn. A newer place of the same finger replaces it, as only the
/// newest matters; the next finger down or up ends that, so moves never change gestures.
static NSMutableArray *gWaitingMove;

static void QueueTouch(NSString *phase, NSArray *points) {
  if (![phase isEqual:@"move"]) {
    uint64_t type = [phase isEqual:@"up"] ? TouchUp : TouchDown;
    @synchronized(gInput) {
      gWaitingMove = nil;
    }
    dispatch_async(gInput, ^{
      Touch(type, points);
    });
    return;
  }
  NSMutableArray *move = [NSMutableArray arrayWithObject:points];
  @synchronized(gInput) {
    if (gWaitingMove) {
      gWaitingMove[0] = points;
      return;
    }
    gWaitingMove = move;
  }
  dispatch_async(gInput, ^{
    NSArray *newest;
    @synchronized(gInput) {
      newest = move[0];
      if (gWaitingMove == move) gWaitingMove = nil;
    }
    Touch(TouchMove, newest);
  });
}

static void PressKeys(NSArray *keys) {
  static const uint32_t kCommand = 0xE3, kShift = 0xE1;
  for (NSArray *key in keys) {
    if (![key isKindOfClass:NSArray.class] || key.count < 2) continue;
    uint32_t usage = [key[0] unsignedIntValue], modifiers = [key[1] unsignedIntValue];
    if (usage < 4 || usage > 0xE7) continue;
    if (modifiers & 1) SendInput(gKey(kCommand, Press));
    if (modifiers & 2) SendInput(gKey(kShift, Press));
    WaitSinceLast(kKeyGap);
    SendInput(gKey(usage, Press));
    WaitSinceLast(kKeyGap);
    SendInput(gKey(usage, Release));
    if (modifiers & 2) SendInput(gKey(kShift, Release));
    if (modifiers & 1) SendInput(gKey(kCommand, Release));
  }
}

static void PressButton(NSString *name) {
  uint32_t button = [name isEqual:@"lock"] ? 1 : 0;
  SendInput(gButton(button, Press, ButtonTarget));
  usleep(80000);
  SendInput(gButton(button, Release, ButtonTarget));
}

/// Tells the phone it was turned, in the message its own motion sensors would send.
static void Turn(void) {
  NSError *error = nil;
  mach_port_t port = [gDevice lookup:@"PurpleWorkspacePort" error:&error];
  if (!port) {
    SendEvent(@{@"event" : @"notice", @"message" : error.localizedDescription ?: @"Not turned"});
    return;
  }
  gOnItsSide = !gOnItsSide;
  uint8_t bytes[0x70] = {0};
  mach_msg_header_t *header = (void *)bytes;
  header->msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0);
  header->msgh_size = 0x6c;
  header->msgh_remote_port = port;
  header->msgh_id = 0x7b;
  uint32_t kind = 50 | 0x20000, size = 4;
  uint32_t orientation = gOnItsSide ? DeviceOnItsSide : DevicePortrait;
  memcpy(bytes + 0x18, &kind, sizeof kind);
  memcpy(bytes + 0x48, &size, sizeof size);
  memcpy(bytes + 0x4c, &orientation, sizeof orientation);
  // Never wait for a phone that does not take the message.
  mach_msg(header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, header->msgh_size, 0, MACH_PORT_NULL, 1000,
           MACH_PORT_NULL);
  mach_port_deallocate(mach_task_self(), port);
}

static void Perform(NSDictionary *order) {
  NSString *what = order[@"do"];
  if ([what isEqual:@"frame"]) {
    dispatch_async(gScreen, ^{
      gWanted = MIN(gWanted + 1, 2);
      SendFrameIfWanted();
    });
  } else if ([what isEqual:@"size"] && [order[@"side"] isKindOfClass:NSNumber.class]) {
    NSUInteger side = [order[@"side"] unsignedIntegerValue];
    dispatch_async(gScreen, ^{
      if (side < 200 || side > 4096 || side == gSide) return;
      gSide = side;
      gChanged = YES;
      SendFrameIfWanted();
    });
  } else if ([what isEqual:@"picture"]) {
    dispatch_async(gScreen, ^{
      SendPicture();
    });
  } else if ([what isEqual:@"touch"] && [order[@"points"] isKindOfClass:NSArray.class]) {
    QueueTouch(order[@"phase"], order[@"points"]);
  } else if ([what isEqual:@"keys"] && [order[@"keys"] isKindOfClass:NSArray.class]) {
    NSArray *keys = order[@"keys"];
    dispatch_async(gInput, ^{
      PressKeys(keys);
    });
  } else if ([what isEqual:@"button"]) {
    NSString *name = order[@"name"];
    dispatch_async(gInput, ^{
      PressButton(name);
    });
  } else if ([what isEqual:@"turn"]) {
    dispatch_async(gInput, ^{
      Turn();
    });
  }
}

/// Reads orders until standard input closes, which ends the program.
static void ReadOrders(void) {
  NSMutableData *pending = [NSMutableData data];
  uint8_t chunk[65536];
  while (true) {
    ssize_t count = read(STDIN_FILENO, chunk, sizeof chunk);
    if (count < 0 && errno == EINTR) continue;
    if (count <= 0) _exit(0);
    [pending appendBytes:chunk length:(NSUInteger)count];
    @autoreleasepool {
      const uint8_t *bytes = pending.bytes;
      NSUInteger start = 0;
      for (NSUInteger i = 0; i < pending.length; i++) {
        if (bytes[i] != '\n') continue;
        id order = [NSJSONSerialization
            JSONObjectWithData:[pending subdataWithRange:NSMakeRange(start, i - start)]
                       options:0
                         error:nil];
        start = i + 1;
        if ([order isKindOfClass:NSDictionary.class]) Perform(order);
      }
      [pending replaceBytesInRange:NSMakeRange(0, start) withBytes:NULL length:0];
      if (pending.length > kMaxLine) Fail(@"failed", @"An order was too long.");
    }
  }
}

#pragma mark - Start

static id<SimulatorParts> FindDevice(NSString *developerDirectory, NSString *udid) {
  Need(dlopen("/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator",
              RTLD_NOW) != NULL,
       @"CoreSimulator");
  id contexts = NSClassFromString(@"SimServiceContext");
  NeedMethod(contexts, @selector(sharedServiceContextForDeveloperDir:error:));
  NSError *error = nil;
  id<SimulatorParts> context = [contexts sharedServiceContextForDeveloperDir:developerDirectory
                                                                       error:&error];
  if (!context) Fail(@"failed", error.localizedDescription);
  id<SimulatorParts> set =
      [NeedMethod(context, @selector(defaultDeviceSetWithError:)) defaultDeviceSetWithError:&error];
  if (!set) Fail(@"failed", error.localizedDescription);
  for (id<SimulatorParts> device in [NeedMethod(set, @selector(devices)) devices]) {
    if ([[NeedMethod(device, @selector(UDID)) UDID].UUIDString isEqual:udid]) {
      NeedMethod(device, @selector(state));
      NeedMethod(device, @selector(io));
      NeedMethod(device, @selector(lookup:error:));
      return device;
    }
  }
  Fail(@"gone", @"This simulator is no longer there.");
}

/// The phone's own screen: type 0. Others are for CarPlay and external displays.
static id<SimulatorParts> FindScreen(id<SimulatorParts> device) {
  SEL enumerate = @selector(enumerateScreensWithCompletionQueue:completionHandler:);
  dispatch_queue_t queue = dispatch_queue_create("screens", DISPATCH_QUEUE_SERIAL);
  BOOL listed = NO;
  id<SimulatorParts> io = [device io];
  if (!io) return nil;
  for (id<SimulatorParts> port in [NeedMethod(io, @selector(ioPorts)) ioPorts]) {
    if (![port respondsToSelector:@selector(descriptor)]) continue;
    id<SimulatorParts> descriptor = [port descriptor];
    if (![descriptor respondsToSelector:enumerate]) continue;
    listed = YES;
    __block NSArray *screens = nil;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    [descriptor enumerateScreensWithCompletionQueue:queue
                                  completionHandler:^(NSArray *found, NSError *error) {
                                    screens = found;
                                    dispatch_semaphore_signal(done);
                                  }];
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC))) continue;
    // Only out here: asking for the properties inside the handler above never returns.
    for (id<SimulatorParts> screen in screens) {
      id<SimulatorParts> properties =
          [NeedMethod(screen, @selector(screenProperties)) screenProperties];
      if ([NeedMethod(properties, @selector(screenType)) screenType] != 0) continue;
      gOrientation = (uint8_t)[NeedMethod(properties, @selector(uiOrientation)) uiOrientation];
      return screen;
    }
  }
  Need(listed || [device state] != StateBooted, @"the list of screens");
  return nil;
}

static void WatchScreen(id<SimulatorParts> screen) {
  NeedMethod(screen, @selector(registerScreenCallbacksWithUUID:
                                                 callbackQueue:
                                                 frameCallback:
                                       surfacesChangedCallback:
                                     propertiesChangedCallback:));
  [screen registerScreenCallbacksWithUUID:[NSUUID UUID]
      callbackQueue:gScreen
      frameCallback:^{
        gChanged = YES;
        SendFrameIfWanted();
      }
      surfacesChangedCallback:^(IOSurface *whole, IOSurface *visible) {
        gWhole = whole ?: visible;
        gVisible = visible ?: whole;
        gChanged = YES;
        SendFrameIfWanted();
      }
      propertiesChangedCallback:^(id<SimulatorParts> properties) {
        uint8_t orientation = (uint8_t)[properties uiOrientation];
        if (orientation == gOrientation) return;
        gOrientation = orientation;
        gChanged = YES;
        SendFrameIfWanted();
      }];
}

static void FindInput(NSString *developerDirectory, id<SimulatorParts> device) {
  NSArray *places = @[
    [[developerDirectory stringByDeletingLastPathComponent]
        stringByAppendingPathComponent:@"SharedFrameworks/SimulatorKit.framework/SimulatorKit"],
    [developerDirectory
        stringByAppendingPathComponent:@"Library/PrivateFrameworks/SimulatorKit.framework/SimulatorKit"],
  ];
  void *kit = NULL;
  for (NSString *place in places)
    if (!kit) kit = dlopen(place.fileSystemRepresentation, RTLD_NOW);
  Need(kit != NULL, @"SimulatorKit");
  gTouch = (TouchMessage)dlsym(kit, "IndigoHIDMessageForMouseNSEvent");
  gButton = (ButtonMessage)dlsym(kit, "IndigoHIDMessageForButton");
  gKey = (KeyMessage)dlsym(kit, "IndigoHIDMessageForKeyboardArbitrary");
  Need(gTouch && gButton && gKey, @"the input messages");
  Class client = NSClassFromString(@"_TtC12SimulatorKit24SimDeviceLegacyHIDClient");
  Need([client instancesRespondToSelector:@selector(initWithDevice:error:)] &&
           [client instancesRespondToSelector:@selector(sendWithMessage:
                                                           freeWhenDone:
                                                        completionQueue:
                                                             completion:)],
       @"the input client");
  NSError *error = nil;
  gInputClient = [(id<SimulatorParts>)[client alloc] initWithDevice:device error:&error];
  if (!gInputClient) Fail(@"failed", error.localizedDescription);
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    signal(SIGPIPE, SIG_IGN);
    gOutput = dispatch_queue_create("output", DISPATCH_QUEUE_SERIAL);
    gScreen = dispatch_queue_create("screen", DISPATCH_QUEUE_SERIAL);
    gInput = dispatch_queue_create("input", DISPATCH_QUEUE_SERIAL);
    if (argc < 3) Fail(@"failed", @"Name the developer directory and the simulator.");

    // Standard input closes when CoWork ends, and this covers a parent that dies while something
    // else still holds the pipe.
    dispatch_source_t parent = dispatch_source_create(DISPATCH_SOURCE_TYPE_PROC, (uintptr_t)getppid(),
                                                      DISPATCH_PROC_EXIT, gOutput);
    dispatch_source_set_event_handler(parent, ^{
      _exit(0);
    });
    dispatch_resume(parent);

    @try {
      NSString *developerDirectory = @(argv[1]);
      gDevice = FindDevice(developerDirectory, [@(argv[2]) uppercaseString]);
      if ([gDevice state] != StateBooted) Fail(@"off", @"This simulator is off.");
      id<SimulatorParts> screen = nil;
      // Right after the start the phone may have no screen yet.
      for (int attempt = 0; attempt < 40 && !screen; attempt++) {
        if (attempt) usleep(250000);
        screen = FindScreen(gDevice);
      }
      if (!screen) Fail(@"failed", @"The simulator shows no screen.");
      FindInput(developerDirectory, gDevice);
      gOnItsSide = gOrientation != OrientationPortrait;
      WatchScreen(screen);
    } @catch (NSException *exception) {
      Fail(@"unsupported", exception.reason);
    }

    dispatch_source_t alive = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, gOutput);
    dispatch_source_set_timer(alive, DISPATCH_TIME_NOW, NSEC_PER_SEC, NSEC_PER_SEC / 4);
    dispatch_source_set_event_handler(alive, ^{
      if ([gDevice state] == StateBooted) return;
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
        SendEvent(@{@"event" : @"off"});
        _exit(0);
      });
    });
    dispatch_resume(alive);

    SendEvent(@{@"event" : @"ready"});
    ReadOrders();
  }
  return 0;
}
