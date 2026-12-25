// Package app names the Sleutel client: its app identifier (the one place it is written in the Go code; the .desktop
// file is named after it, and the Wayland portals key their choices on it, so it cannot change later), its version
// and where its releases are.
package app

import "strings"

// AppID is the client's permanent identifier, under the GitHub account of the project's owner.
const AppID = "io.github.ivenge.sleutel"

// Name is the program's name as people see it.
const Name = "Sleutel client"

// Version is the client's version; a release build sets it from clients/VERSION (build.sh).
var Version = "0.1.0"

// Repository is the project's repository on GitHub, read from the app identifier: io.github.<owner>.<name>.
func Repository() string {
	parts := strings.Split(AppID, ".")
	return "https://github.com/" + parts[2] + "/" + parts[3]
}

// ReleasePage is the page of one client release.
func ReleasePage(version string) string { return Repository() + "/releases/tag/client-v" + version }

// ReleasesAPI lists the releases of the repository.
func ReleasesAPI() string {
	parts := strings.Split(AppID, ".")
	return "https://api.github.com/repos/" + parts[2] + "/" + parts[3] + "/releases?per_page=30"
}
