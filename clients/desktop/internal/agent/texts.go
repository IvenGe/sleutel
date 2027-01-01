package agent

import (
	"fmt"

	"sleutel/client/internal/terms"
)

// The texts of the client (DESIGN device-control §1.3, §1.8, §1.11, §1.12, §2.8).
const (
	RootText      = "Sleutel client does not run as administrator (or root), because every command it runs would then have those rights. Start it as yourself."
	RestartText   = "Sleutel client ended while a command was running, so it started paused. Resume it if that was you."
	UnpairedText  = "This computer was unpaired from Sleutel. Pair it again to use it."
	StopText      = "Sleutel stopped and is paused on this computer. Resume it in " + TrayMenu + "."
	NotPairedText = "This computer is not paired with a Sleutel. In Sleutel: Settings › Computer › Paired devices › Pair a device…, then run: sleutel-client pair <the pairing link> --name <a name for this computer>"
)

// The menu the client's icon opens, as the person at this computer knows it (§1.8): a Mac has a menu-bar icon, no tray.
const (
	TrayMenu    = "the tray menu"
	MenuBarMenu = "its menu in the menu bar"
)

// StopTextIn is the stop key's notification, naming the menu where Resume is.
func StopTextIn(menu string) string {
	return "Sleutel stopped and is paused on this computer. Resume it in " + menu + "."
}

// FirstRun is the client's first-run screen (§1.2).
func FirstRun() (title string, lines []string) { return FirstRunWith("Ctrl+Alt+Shift+Esc") }

// FirstRunWith is the first-run screen with the stop key as this computer's keyboard names it: Control+Option+Shift+Esc
// on a Mac (§1.8).
func FirstRunWith(stopKey string) (title string, lines []string) {
	return "Sleutel client", []string{
		"This program lets your own Sleutel use this computer, but only as you allow here:",
		"  · run commands, see the screen, use the mouse and keyboard, or read and write chosen folders;",
		"  · each of these is off until you turn it on, and you can choose to be asked every time;",
		"  · a frame shows while Sleutel uses the screen, and " + stopKey + " stops it at once;",
		"  · everything it does is written in a log that stays on this computer.",
		"A command that Sleutel runs can do anything you can do. Allow commands only where you would let someone type at this computer.",
	}
}

// ClonedText is said when two programs answer with this computer's key.
func ClonedText(name string) string {
	return fmt.Sprintf("Two programs answer as “%s”. Its key may have been copied. Unpair it, then pair it again.", name)
}

// NotReachedText is said when the device unpaired itself but could not tell the server.
func NotReachedText(name string) string {
	return fmt.Sprintf("Sleutel could not be reached. Unpair “%s” there too: Settings › Computer › Paired devices.", name)
}

// PairQuestion is the client's own question before it pairs (§1.3).
func PairQuestion(host string) (title, line string) {
	return fmt.Sprintf("Pair this computer with %s?", host), "Sleutel there can then ask to use this computer. Everything stays off until you turn it on here."
}

// offWords say which kind is off, in the log line of a job refused for it.
var offWords = map[string]string{
	terms.Commands: "running commands is off",
	terms.Screen:   "seeing the screen is off",
	terms.Input:    "using the mouse and keyboard is off",
	terms.Files:    "reading and writing files is off",
}

// actWords name what Sleutel does on the screen, by kind, in the log line of a batch that turning it off stopped.
var actWords = map[string]string{
	terms.Screen: "seeing the screen",
	terms.Input:  "using the mouse and keyboard",
}

var reasonWords = map[string]string{
	"off":       "running commands is off",
	"paused":    "Sleutel is paused here",
	"cloned":    "two programs answer with this computer's key",
	"bad-job":   "this client does not know that job",
	"no-screen": "this client cannot see the screen yet",
	"no-input":  "this client cannot use the mouse and keyboard yet",
	"locked":    "the screen is locked",
	"expired":   "the job came too late",
}

// batchWords say in the log why a step of a batch was not done.
var batchWords = map[string]string{
	"changed":     "another app was there than the question named",
	"own":         "that is a window of the Sleutel client",
	"blanked":     "that app is blanked",
	"terminal":    "that is a terminal, and running commands is off",
	"batch-time":  "it ran longer than 60 seconds",
	"server-lost": "Sleutel's server could not be reached for 30 seconds",
	"takeover":    "you took over the mouse or keyboard",
	"locked":      "the screen is locked",
	"not-in-apps": "that app is not among the allowed ones",
	// Windows (§2.7): UIPI drops input to such a window without a word, and the secure desktop takes none at all.
	"elevated":       "that window runs as administrator",
	"secure-desktop": "Windows shows its secure desktop (a security prompt or the sign-in screen)",
}

// EscapedText is said when a program that a command started ended that command's sentinel (§2.8).
const EscapedText = "A program that a Sleutel command started stopped the client from following that command, so the client paused: what the command started may run where the client cannot see it. Resume it if that was you."

// LeftText is said when a run of the client starts and finds programs that the commands of an earlier run left running.
func LeftText(n int) string {
	return fmt.Sprintf("Programs that Sleutel commands started before the client last ended still run (%d), so it started paused. End them in the tray, or resume it once they are done.", n)
}

// UnknownLockWords say why the mouse and keyboard are refused where the client cannot tell whether the screen is locked
// (§6.2).
const UnknownLockWords = "the client cannot tell whether the screen is locked, so it does not use the mouse and keyboard"

// TakeoverUnheardWords say why the mouse and keyboard are refused where the client cannot hear the person take them
// over (Windows: it did not let the client's mouse and keyboard hooks in): nothing could stop Sleutel there by the
// person's own hand (§1.8).
const TakeoverUnheardWords = "the client cannot hear when you use the mouse or keyboard yourself, so it does not use them"

// What a step says on a desktop that tells no app which window is at the point or has the keyboard (Wayland, §2.8,
// §5.4): every click and key is decided as typed into a terminal too, and nothing is sent while an app is blanked.
const (
	BlindTerminalWords = "your desktop does not tell Sleutel which app is under the pointer or has the keyboard, so on this desktop every click and key counts as typed into a terminal, and running commands is off"
	BlindBlankedWords  = "your desktop does not tell Sleutel which app is under the pointer or has the keyboard, so while you have blanked apps it does not use the mouse and keyboard here"
	BlindNote          = "Your desktop does not tell Sleutel which app is under the pointer or has the keyboard, so these are asked as commands too: what Sleutel types could go into a terminal."
)

// NoStandingText says why the Terms page offers Off and Ask every time only, for the screen or the mouse and keyboard
// (§1.9: not offered on X11 while the client cannot tell whether the screen is locked).
func NoStandingText(kind string) string {
	what := "see the screen"
	if kind == terms.Input {
		what = "use the mouse and keyboard"
	}
	return "Sleutel cannot tell here whether the screen is locked, so it does not " + what + " without asking."
}

// NoFrameText says why the Terms page offers Off and Ask every time only, for the screen or the mouse and keyboard, where
// the client cannot show that it acts (§1.8: no frame can be drawn here).
func NoFrameText(kind string) string {
	what := "see the screen"
	if kind == terms.Input {
		what = "use the mouse and keyboard"
	}
	return "Sleutel cannot show here when it acts, so it does not " + what + " without asking."
}
