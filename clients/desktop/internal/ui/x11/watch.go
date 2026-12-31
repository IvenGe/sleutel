//go:build linux

// The take-over watch of a display (DESIGN device-control §1.8, §6.2): it reads the raw events of XInput2 that the
// client's own connection gets anyway, for its windows, and says when one of them is the person's own (TakesOver).
package x11

import "sync"

// Watch starts hearing the person take over: person gets a value at the first key or button they press, or the first
// move of the pointer, with a device of their own, from now on; stop ends the watch (more than once does no harm).
func (d *Display) Watch() (person <-chan struct{}, stop func()) {
	raws := make(chan Raw, 256)
	out := make(chan struct{}, 1)
	done := make(chan struct{})
	d.mu.Lock()
	d.raws[raws] = true
	d.mu.Unlock()
	go func() {
		for {
			select {
			case <-done:
				return
			case r := <-raws:
				d.mu.Lock()
				devs := d.devs // read again by rawEvents when the devices change
				d.mu.Unlock()
				if TakesOver(devs, r) {
					select {
					case out <- struct{}{}:
					default:
					}
				}
			}
		}
	}()
	var once sync.Once
	return out, func() {
		once.Do(func() {
			d.mu.Lock()
			delete(d.raws, raws)
			d.mu.Unlock()
			close(done)
		})
	}
}
