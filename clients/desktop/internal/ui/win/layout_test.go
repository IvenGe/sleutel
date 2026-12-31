// Where the client's own windows stand on a Windows monitor and how large they are drawn, over a given DPI and text
// size (DESIGN device-control §1.6, §6.1, §6.3): pure, so it is tested on every system.
package win

import (
	"image"
	"testing"
)

func TestTheClientsWindowIsDrawnAtTheWholeStepNearestTheMonitorsScaleAndTextSize(t *testing.T) {
	pic := image.Pt(800, 480)
	border := image.Pt(16, 39)           // a caption and a frame, as AdjustWindowRectExForDpi gives them
	work := image.Rect(0, 0, 3840, 2100) // 4 times the picture fits here, 5 times does not
	for _, c := range []struct {
		dpi, text, want int
	}{
		{96, 100, 1},   // 100 %
		{120, 100, 1},  // 125 %: 1.25 is nearer 1
		{143, 100, 1},  // 1.49
		{144, 100, 2},  // 150 %: halfway goes up, so that the text is not smaller than the rest of Windows
		{168, 100, 2},  // 175 %
		{192, 100, 2},  // 200 %
		{216, 100, 2},  // 225 %
		{240, 100, 3},  // 250 %
		{288, 100, 3},  // 300 %
		{336, 100, 4},  // 350 %
		{96, 125, 1},   // Settings › Accessibility › Text size at 125 %
		{96, 150, 2},   // and at 150 %
		{96, 225, 2},   // and at 225 %, the most Windows offers
		{120, 150, 2},  // 1.875
		{120, 200, 3},  // 2.5
		{192, 175, 4},  // 3.5
		{72, 225, 2},   // 1.6875
		{96, 0, 1},     // a text size Windows did not say: as 100 %
		{96, 99, 1},    // below 100 %: as 100 %
		{96, 400, 2},   // past 225 %: as 225 %
		{240, 99, 3},   // as 100 %: 2.5
		{0, 100, 1},    // a DPI Windows did not say: as 96
		{48, 100, 1},   // never below the picture's own size
		{192, 225, 4},  // 4.5: 5 times does not fit, 4 times does
		{1000, 100, 4}, // a DPI past any monitor's: the largest that fits
	} {
		l := LayoutFor(pic, c.dpi, c.text, border, work)
		if l.Scale != c.want {
			t.Errorf("%d dpi, text %d %%: scale %d, want %d", c.dpi, c.text, l.Scale, c.want)
		}
		w, h := pic.X*l.Scale+border.X, pic.Y*l.Scale+border.Y
		if l.Window.Dx() != w || l.Window.Dy() != h {
			t.Errorf("%d dpi, text %d %%: window %v, want %dx%d", c.dpi, c.text, l.Window, w, h)
		}
		if !l.Window.In(work) {
			t.Errorf("%d dpi, text %d %%: window %v is not inside the work area %v", c.dpi, c.text, l.Window, work)
		}
	}
}

func TestTheClientsWindowStandsInTheMiddleOfTheWorkAreaOfItsMonitor(t *testing.T) {
	pic := image.Pt(800, 400)
	border := image.Pt(20, 40)
	for _, c := range []struct {
		name string
		work image.Rectangle
		dpi  int
		want image.Rectangle
	}{
		{"the main monitor, the taskbar below", image.Rect(0, 0, 1920, 1040), 96, image.Rect(550, 300, 1370, 740)},
		{"a monitor left of the main one", image.Rect(-1920, 0, 0, 1040), 96, image.Rect(-1370, 300, -550, 740)},
		{"a monitor above, the taskbar on its left", image.Rect(48, -1080, 1920, 0), 96, image.Rect(574, -760, 1394, -320)},
		{"a 4K monitor at 150 %", image.Rect(0, 0, 3840, 2100), 144, image.Rect(1110, 630, 2730, 1470)},
		{"a 1280×720 monitor at 200 %: twice would not fit", image.Rect(0, 0, 1280, 680), 192, image.Rect(230, 120, 1050, 560)},
	} {
		if got := LayoutFor(pic, c.dpi, 100, border, c.work); got.Window != c.want {
			t.Errorf("%s: %v (scale %d), want %v", c.name, got.Window, got.Scale, c.want)
		}
	}
}

func TestAWindowLargerThanTheWorkAreaStartsAtItsTopSoThatItsCaptionCanBeReached(t *testing.T) {
	l := LayoutFor(image.Pt(800, 900), 96, 100, image.Pt(16, 39), image.Rect(-1024, 0, 0, 728))
	if l.Scale != 1 || l.Window.Min != image.Pt(-920, 0) {
		t.Errorf("%+v: too high for the work area, it starts at its top, and stays in the middle from left to right", l)
	}
	l = LayoutFor(image.Pt(800, 400), 96, 100, image.Pt(16, 39), image.Rect(0, 0, 640, 1040))
	if l.Window.Min != image.Pt(0, 300) {
		t.Errorf("%+v: too wide for the work area, it starts at its left and stays in the middle from top to bottom", l)
	}
}
