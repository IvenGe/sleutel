// A program that holds the update package and nothing of the client's test hook: built with the tag
// sleutel_testhooks it holds update.TestReleaseHook alone, so test/client/update-release.test.js can see
// clients/check-release.sh refuse a binary whose Update could take a test's release key.
package main

import (
	"fmt"

	"sleutel/client/internal/update"
)

func main() { fmt.Println(update.AssetFor("linux", "amd64")) }
