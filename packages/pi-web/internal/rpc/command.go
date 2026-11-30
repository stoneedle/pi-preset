package rpc

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func piCommand(args ...string) (*exec.Cmd, string, error) {
	if preset := os.Getenv("PI_WEB_PI_PRESET"); preset != "" {
		node, err := exec.LookPath("node")
		if err != nil {
			return nil, "", err
		}
		script := `import { pathToFileURL } from 'node:url';
const { piLaunchSpec } = await import(pathToFileURL(process.argv[1]));
process.stdout.write(JSON.stringify(await piLaunchSpec()));`
		output, err := exec.Command(node, "--input-type=module", "-e", script, preset).Output()
		if err != nil {
			if exit, ok := err.(*exec.ExitError); ok {
				return nil, "", fmt.Errorf("Pi preset 启动配置不可用: %w: %s", err, exit.Stderr)
			}
			return nil, "", err
		}
		var spec struct{ Entry, Preload string }
		if err := json.Unmarshal(output, &spec); err != nil {
			return nil, "", fmt.Errorf("读取 Pi preset 启动配置: %w", err)
		}
		if !filepath.IsAbs(spec.Entry) || spec.Preload == "" {
			return nil, "", fmt.Errorf("Pi preset 未提供 CLI 路径或预加载模块")
		}
		return exec.Command(node, append([]string{spec.Entry}, args...)...), spec.Preload, nil
	}
	binary, err := exec.LookPath("pi")
	if err != nil {
		return nil, "", fmt.Errorf("pi executable not found: %w", err)
	}
	if runtime.GOOS != "windows" || strings.EqualFold(filepath.Ext(binary), ".exe") {
		return exec.Command(binary, args...), "", nil
	}
	// Execute the npm CLI with Node, not cmd.exe: session paths remain literal arguments.
	entry := filepath.Join(filepath.Dir(binary), "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js")
	if _, err := os.Stat(entry); err != nil {
		return nil, "", fmt.Errorf("Pi CLI entry unavailable: %w", err)
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return nil, "", err
	}
	return exec.Command(node, append([]string{entry}, args...)...), "", nil
}
