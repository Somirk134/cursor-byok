package buildinfo

import "strings"

const (
	ReleaseRepo    = "lancemorii-git/cursor-byok"
	ReleaseAPIURL  = "https://gitee.com/api/v5/repos/lancemorii-git/cursor-byok/releases/latest"
	UpdateBaseURL  = "https://gitee.com/lancemorii-git/cursor-byok/releases/latest/download/"
	ReleasePageURL = "https://gitee.com/lancemorii-git/cursor-byok/releases"
)

// Version is injected at build time from build/config.yml.
var Version = "0.0.0"

func CurrentVersion() string {
	version := strings.TrimSpace(strings.TrimPrefix(Version, "v"))
	if version == "" {
		return "0.0.0"
	}
	return version
}

func ReleaseTag() string {
	return "v" + CurrentVersion()
}
