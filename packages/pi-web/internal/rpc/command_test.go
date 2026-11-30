package rpc

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestPresetRuntimeWithShadowedPi(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("requires Node")
	}
	root := t.TempDir()
	shim := "pi"
	if runtime.GOOS == "windows" {
		shim += ".cmd"
	}
	if err := os.WriteFile(filepath.Join(root, shim), nil, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", root+string(os.PathListSeparator)+os.Getenv("PATH"))
	provider := filepath.Join(root, "preset runtime.mjs")
	if err := os.WriteFile(provider, []byte(`
import { fileURLToPath } from 'node:url';
export async function piLaunchSpec() {
  const packageRoot = fileURLToPath(new URL('.', import.meta.url));
  return { packageRoot, entry: fileURLToPath(new URL('cli.js', import.meta.url)), preload: new URL('adapter.mjs', import.meta.url).href };
}
`), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PI_WEB_PI_PRESET", provider)
	session := filepath.Join(root, "session & name.jsonl")
	cmd, preload, err := piCommand("--session", session)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmd.Args) != 4 || cmd.Args[1] != filepath.Join(root, "cli.js") || cmd.Args[3] != session || !strings.HasSuffix(preload, "/adapter.mjs") {
		t.Fatalf("unexpected native launch: %q, preload %q", cmd.Args, preload)
	}

	got, err := runSDK(context.Background(), `process.stdout.write(JSON.stringify({ entry }));`)
	if err != nil {
		t.Fatal(err)
	}
	if got["entry"] != filepath.Join(root, "dist", "index.js") {
		t.Fatalf("unexpected SDK entry: %v", got["entry"])
	}
}
