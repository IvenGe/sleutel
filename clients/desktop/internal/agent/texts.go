package agent

import "fmt"

// The texts of the client (DESIGN device-control §1.3, §1.8, §1.11, §1.12, §2.8).
const (
	RootText      = "Sleutel client does not run as administrator (or root), because every command it runs would then have those rights. Start it as yourself."
	RestartText   = "Sleutel client ended while a command was running, so it started paused. Resume it if that was you."
	UnpairedText  = "This computer was unpaired from Sleutel. Pair it again to use it."
	StopText      = "Sleutel stopped and is paused on this computer. Resume it in the tray menu."
	NotPairedText = "This computer is not paired with a Sleutel. In Sleutel: Settings › Computer › Paired devices › Pair a device…, then run: sleutel-client pair <the pairing link> --name <a name for this computer>"
)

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

var reasonWords = map[string]string{
	"off":       "running commands is off",
	"paused":    "Sleutel is paused here",
	"cloned":    "two programs answer with this computer's key",
	"bad-job":   "this client does not know that job",
	"no-screen": "this client cannot see the screen yet",
	"no-input":  "this client cannot use the mouse and keyboard yet",
	"expired":   "the job came too late",
}
