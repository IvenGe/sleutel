// What a Windows computer says it is, for the pairing (DESIGN device-control §1.3): the edition and its version as
// Windows' own registry names them, read in main_windows.go. Pure, so it is tested on every system.
package app

import "strings"

// WindowsText names Windows from its ProductName, DisplayVersion and CurrentBuild. Windows 11 still writes "Windows 10"
// in ProductName; its builds start at 22000, so those are named Windows 11.
func WindowsText(product, display string, build int) string {
	product, display = strings.TrimSpace(product), strings.TrimSpace(display)
	if build >= 22000 {
		product = strings.Replace(product, "Windows 10", "Windows 11", 1)
	}
	if product == "" {
		product = "Windows"
	}
	if display != "" {
		product += " " + display
	}
	return product
}
