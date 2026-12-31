// The Windows client's own texts (DESIGN device-control §1.2): the question before it installs itself and the hint
// about the tray icon that Windows 11 hides, word for word as the design writes them.
package ui

// InstallQuestion is asked after the first-run screen, in the client's own window, before the client installs itself.
func InstallQuestion() Confirmation {
	return Confirmation{Title: "Install Sleutel client for you (no administrator needed)?", Lines: []string{"It will start when you sign in."}, Yes: "Install", No: "Run once without installing"}
}

// TrayHint says how to keep the tray icon shown; TraySettings opens that page of Windows' Settings.
const (
	TrayHint     = "Windows may hide the Sleutel icon. To see it always: Settings › Personalization › Taskbar › Other system tray icons › Sleutel client."
	TraySettings = "ms-settings:taskbar"
)
