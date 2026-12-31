// Package mac is what the Mac client shows and hears at the Mac (DESIGN device-control §1.8, §2.8, §6.4): the main
// thread's AppKit application that every window of the client's own and Carbon's stop key need, the frame while Sleutel
// acts, the stop key Control+Option+Shift+Esc, and the take-over watch, an active event tap that exists only while
// Sleutel acts. This file holds the decisions, pure, so that they are tested on every system: which event of the tap is
// the person's, the stop key as Carbon registers it, and where the frame and its label stand. The calls into macOS are
// in the *_darwin.go files, through purego.
package mac

import (
	"image"
	"math"
)

// A TapAction is what the take-over watch does with an event its tap saw.
type TapAction int

const (
	TapPass   TapAction = iota // not the person: pass it on
	TapPerson                  // the person is taking over
	TapEnable                  // macOS turned the tap off for its time: turn it on again
)

func (a TapAction) String() string { return [...]string{"pass", "person", "enable"}[a] }

// The event types of CoreGraphics (CGEventType) the watch hears, and the two macOS sends a tap it turned off.
const (
	evLeftDown, evLeftUp, evRightDown, evRightUp, evMoved, evLeftDragged, evRightDragged = 1, 2, 3, 4, 5, 6, 7
	evKeyDown, evKeyUp, evFlagsChanged                                                   = 10, 11, 12
	evScroll                                                                             = 22
	evOtherDown, evOtherUp, evOtherDragged                                               = 25, 26, 27
	// The trackpad's and a tablet's (NSEventType): a rotation, a gesture begun and ended, a pen moved and brought
	// near, a gesture, a pinch, a swipe, a smart zoom, a Quick Look press and a force press.
	evRotate, evBeginGesture, evEndGesture, evTabletPointer, evTabletProximity = 18, 19, 20, 23, 24
	evGesture, evMagnify, evSwipe, evSmartMagnify, evQuickLook, evPressure     = 29, 30, 31, 32, 33, 34
	evTapDisabledByTimeout                                                     = 0xFFFFFFFE
	evTapDisabledByUserInput                                                   = 0xFFFFFFFF
)

// heard are the events of the person's hands: presses, moves, drags, the wheel, the modifier keys, the trackpad's
// gestures (pinch, rotate, swipe, smart zoom, force press) and a tablet's pen. A release, and the end of a gesture, is
// heard too (the tap passes it on) but is no take-over: a key the person held, or a gesture begun, from before Sleutel
// began ends then.
var heard = map[uint32]bool{evLeftDown: true, evRightDown: true, evMoved: true, evLeftDragged: true, evRightDragged: true,
	evKeyDown: true, evFlagsChanged: true, evScroll: true, evOtherDown: true, evOtherDragged: true,
	evRotate: true, evBeginGesture: true, evTabletPointer: true, evTabletProximity: true, evGesture: true, evMagnify: true,
	evSwipe: true, evSmartMagnify: true, evQuickLook: true, evPressure: true}

// TapMask is the events the tap hears (CGEventMask: a bit for each type).
func TapMask() uint64 {
	var m uint64
	for _, t := range []uint32{evLeftDown, evLeftUp, evRightDown, evRightUp, evMoved, evLeftDragged, evRightDragged,
		evKeyDown, evKeyUp, evFlagsChanged, evScroll, evOtherDown, evOtherUp, evOtherDragged,
		evRotate, evBeginGesture, evEndGesture, evTabletPointer, evTabletProximity, evGesture, evMagnify, evSwipe,
		evSmartMagnify, evQuickLook, evPressure} {
		m |= 1 << t
	}
	return m
}

// TapOf decides an event the tap saw, by its type and its source process (kCGEventSourceUnixProcessID): an event of
// the person's hands whose source is not the client (the hardware is process 0; another program's events count too, as
// the design says) is the person taking over. macOS turns a tap off that answered too slowly (enable it again) or for
// the person's own input it could not see (secure input): that is the person too, as the watch cannot hear them then.
func TapOf(typ uint32, sourcePID int64, self int) TapAction {
	switch {
	case typ == evTapDisabledByTimeout:
		return TapEnable
	case typ == evTapDisabledByUserInput:
		return TapPerson
	case heard[typ] && sourcePID != int64(self):
		return TapPerson
	}
	return TapPass
}

// The stop key (§1.8): Control+Option+Shift+Esc, as RegisterEventHotKey takes it: the Escape key's virtual code and
// Carbon's modifier bits (controlKey, optionKey, shiftKey).
const (
	StopKeyCode      uint32 = 53
	StopKeyModifiers uint32 = 4096 | 2048 | 512
	StopKeyName             = "Control+Option+Shift+Esc"
)

// FrameLabel is the frame's label on a Mac (§1.8).
const FrameLabel = "Sleutel is using this computer · ⌃⌥⇧⎋ stops it"

// frameWidth is how wide the frame's strips are, in points.
const frameWidth = 4

// Strips are the frame's four windows round a display (its bounds in Quartz's points): the top and the bottom along
// the whole width, the left and the right between them.
func Strips(d image.Rectangle) []image.Rectangle {
	w := frameWidth
	return []image.Rectangle{
		image.Rect(d.Min.X, d.Min.Y, d.Max.X, d.Min.Y+w), image.Rect(d.Min.X, d.Max.Y-w, d.Max.X, d.Max.Y),
		image.Rect(d.Min.X, d.Min.Y+w, d.Min.X+w, d.Max.Y-w), image.Rect(d.Max.X-w, d.Min.Y+w, d.Max.X, d.Max.Y-w),
	}
}

// LabelAt is where the label of a size stands on the main display: in its top right corner, inside the frame and under
// the menu bar (menuBar points high), a margin of 4 points from the frame on top and 8 from it on the right.
func LabelAt(main image.Rectangle, size image.Point, menuBar int) image.Rectangle {
	right := main.Max.X - frameWidth - 8
	top := main.Min.Y + menuBar + frameWidth + 4
	return image.Rect(right-size.X, top, right, top+size.Y)
}

// Cocoa is a rectangle of Quartz's global points (top left origin, y down) as AppKit places a window: x, y of its bottom
// left corner counted up from the bottom of the main display, its width and height.
func Cocoa(r, main image.Rectangle) [4]float64 {
	return [4]float64{float64(r.Min.X), float64(main.Max.Y - r.Max.Y), float64(r.Dx()), float64(r.Dy())}
}

// Quartz is a rectangle AppKit placed (x, y of its bottom left corner counted up from the bottom of the main display,
// its width and height) in Quartz's global points: every point it touches.
func Quartz(c [4]float64, main image.Rectangle) image.Rectangle {
	top := float64(main.Max.Y) - (c[1] + c[3])
	return image.Rect(int(math.Floor(c[0])), int(math.Floor(top)), int(math.Ceil(c[0]+c[2])), int(math.Ceil(top+c[3])))
}
