package app

import "testing"

func TestTheReleasesAreFoundFromTheAppID(t *testing.T) {
	if Repository() != "https://github.com/ivenge/sleutel" || ReleasePage("0.5.0") != "https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0" ||
		ReleasesAPI() != "https://api.github.com/repos/ivenge/sleutel/releases?per_page=30" {
		t.Error(Repository(), ReleasePage("0.5.0"), ReleasesAPI())
	}
}
