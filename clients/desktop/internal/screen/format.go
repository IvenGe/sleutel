// How a screen writes its pixels, and their reading into a picture of 8 bits a colour: X11 gives the root window in
// the server's own format (a ZPixmap), which is 32 bits a pixel with 8 bits a colour on nearly every X server of today
// (depth 24, or 32 with alpha), but can be 30 bits deep (10 a colour), 16 or 15 (5 and 6), packed in 24 bits, or in
// the other byte order. Pure, so that every format is tested without an X server of its depth.
package screen

import (
	"errors"
	"image"
	"math/bits"
)

// A Format is how the pixels of a screen are laid out: bits a pixel, the pad of a scan line in bits, the byte order
// (MSB: the most significant byte first) and where each colour is in a pixel.
type Format struct {
	Bits, Pad        int
	MSB              bool
	Red, Green, Blue uint32
}

func (f Format) ok() bool {
	if f.Bits != 16 && f.Bits != 24 && f.Bits != 32 {
		return false
	}
	limit := uint64(1)<<f.Bits - 1
	for _, m := range []uint32{f.Red, f.Green, f.Blue} {
		if m == 0 || uint64(m) > limit {
			return false
		}
	}
	return true
}

// Stride is the bytes of one scan line of w pixels.
func (f Format) Stride(w int) int {
	pad := f.Pad
	if pad <= 0 {
		pad = 32
	}
	return (w*f.Bits + pad - 1) / pad * pad / 8
}

// channel reads one colour of a pixel as 8 bits: a wider colour keeps its top bits, a narrower one is stretched, so
// that its brightest value is 255.
func channel(v, mask uint32) uint8 {
	shift := bits.TrailingZeros32(mask)
	n := bits.OnesCount32(mask)
	c := (v & mask) >> shift
	if n >= 8 {
		return uint8(c >> (n - 8))
	}
	return uint8(c * 255 / (1<<n - 1))
}

// Convert reads h scan lines of w pixels into dst from its row y0 on.
func (f Format) Convert(data []byte, w, h int, dst *image.RGBA, y0 int) error {
	if !f.ok() {
		return errors.New("a pixel format the client cannot read")
	}
	stride, bpp := f.Stride(w), f.Bits/8
	if len(data) < stride*(h-1)+w*bpp {
		return errors.New("the X server gave fewer pixels than it was asked for")
	}
	fast := f.Bits == 32 && !f.MSB && f.Red == 0xff0000 && f.Green == 0xff00 && f.Blue == 0xff
	for y := 0; y < h; y++ {
		src := data[y*stride:]
		out := dst.Pix[(y0+y)*dst.Stride:]
		for x := 0; x < w; x++ {
			if fast { // B, G, R and a byte that is no colour
				out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = src[x*4+2], src[x*4+1], src[x*4], 0xff
				continue
			}
			var v uint32
			p := src[x*bpp : x*bpp+bpp]
			for i := range bpp {
				if f.MSB {
					v = v<<8 | uint32(p[i])
				} else {
					v |= uint32(p[i]) << (8 * i)
				}
			}
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = channel(v, f.Red), channel(v, f.Green), channel(v, f.Blue), 0xff
		}
	}
	return nil
}
