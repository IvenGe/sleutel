// Which OS's kind of disk a folder of Windows is on: always Windows' own here, whose rules the client keeps already (a
// share of another computer is read by Windows too).
package files

// DiskOS is which OS's kind of disk a folder is on, when it is not this computer's own: on Windows none.
func DiskOS(string) string { return "" }
