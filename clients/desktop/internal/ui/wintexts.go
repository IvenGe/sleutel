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

// TrayHintWindow is the first run's window with the tray hint, and its button that opens Windows' taskbar settings.
func TrayHintWindow() Confirmation {
	return Confirmation{Title: TrayHint, Yes: "Open the taskbar settings", No: "Close"}
}

// The Windows client's lines about its own program: the folder an uninstall removes after the client has ended (a
// program that runs cannot be removed on Windows), and why Start at sign-in waits for an install (only the installed
// program starts at sign-in, never a copy in Downloads).
const (
	RemovedLater     = "Its program folder is removed a moment after the client has ended."
	NotInstalledNote = "Start the client when I sign in works once the client is installed: start it again and choose Install."
)
