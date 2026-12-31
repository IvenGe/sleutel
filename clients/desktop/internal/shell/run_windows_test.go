//go:build windows && wintest

// Tested only on windows-latest (clients/ci/windows-tests.yml, tag wintest): commands in PowerShell and cmd inside
// their job object (DESIGN device-control §6.3, P7 "the job object ends a command's children").
package shell

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func alivePid(pid int) bool {
	p, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(p)
	ev, _ := windows.WaitForSingleObject(p, 0)
	return ev == uint32(windows.WAIT_TIMEOUT)
}

// pidOf reads the first line of a command's output as a pid.
func pidOf(t *testing.T, text string) int {
	t.Helper()
	pid, err := strconv.Atoi(strings.TrimSpace(strings.SplitN(text, "\n", 2)[0]))
	if err != nil {
		t.Fatalf("no pid in %q", text)
	}
	return pid
}

func TestPowerShellRunsACommandInTheWorkingFolderWithUTF8Output(t *testing.T) {
	r := &Runner{Workdir: t.TempDir()}
	res := r.Run(context.Background(), Spec{Job: "j-win01", Command: "Write-Output 'héllo ✓'; (Get-Location).Path; $env:SLEUTEL", Timeout: 60 * time.Second})
	if res.Exit != 0 || !strings.Contains(res.Text, "héllo ✓") || !strings.Contains(res.Text, r.Workdir) || !strings.Contains(res.Text, "1") {
		t.Fatalf("result %+v", res)
	}
	if res.Left != 0 {
		t.Errorf("left %d after a command that started nothing", res.Left)
	}
}

func TestTheJobObjectEndsACommandsChildren(t *testing.T) {
	r := &Runner{Workdir: t.TempDir()}
	// A child started through Start-Process stays in the command's job; at the limit the job is closed and it ends.
	cmd := "$p = Start-Process -PassThru -WindowStyle Hidden -FilePath ping.exe -ArgumentList '-n','120','127.0.0.1'; Write-Output $p.Id; Start-Sleep 120"
	res := r.Run(context.Background(), Spec{Job: "j-win02", Command: cmd, Timeout: 8 * time.Second})
	if !res.TimedOut {
		t.Fatalf("result %+v", res)
	}
	pid := pidOf(t, res.Text)
	for end := time.Now().Add(3 * time.Second); alivePid(pid) && time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
	}
	if alivePid(pid) {
		t.Fatalf("ping.exe %d still runs after the command's job was closed", pid)
	}
}

func TestAProgramACommandLeftRunningIsCountedAndEndedByEndThem(t *testing.T) {
	r := &Runner{Workdir: t.TempDir()}
	cmd := "$p = Start-Process -PassThru -WindowStyle Hidden -FilePath ping.exe -ArgumentList '-n','120','127.0.0.1'; Write-Output $p.Id"
	res := r.Run(context.Background(), Spec{Job: "j-win03", Command: cmd, Timeout: 30 * time.Second})
	pid := pidOf(t, res.Text)
	if res.Exit != 0 || res.Left != 1 {
		t.Fatalf("result %+v, want left 1", res)
	}
	if l := r.Left(); len(l) != 1 || l[0].Pid != pid || l[0].Job != "j-win03" {
		t.Fatalf("Left = %+v", l)
	}
	if n := r.EndLeft(); n != 1 {
		t.Errorf("EndLeft = %d", n)
	}
	for end := time.Now().Add(3 * time.Second); alivePid(pid) && time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
	}
	if alivePid(pid) || len(r.Left()) != 0 {
		t.Fatalf("ping.exe %d runs on after End them", pid)
	}
}

func TestStopEndsACommandAndTheStopKeyWhatItLeft(t *testing.T) {
	r := &Runner{Workdir: t.TempDir()}
	done := make(chan Result, 1)
	go func() {
		done <- r.Run(context.Background(), Spec{Job: "j-win04", Command: "Start-Sleep 120", Timeout: time.Minute})
	}()
	for !r.Running() {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(500 * time.Millisecond)
	if !r.Stop("j-win04") {
		t.Fatal("Stop found no running job")
	}
	select {
	case res := <-done:
		if !res.Stopped {
			t.Errorf("result %+v", res)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Stop did not end the command")
	}
	res := r.Run(context.Background(), Spec{Job: "j-win05", Command: "$p = Start-Process -PassThru -WindowStyle Hidden -FilePath ping.exe -ArgumentList '-n','120','127.0.0.1'; Write-Output $p.Id", Timeout: 30 * time.Second})
	pid := pidOf(t, res.Text)
	if n := r.StopAll(); n < 1 {
		t.Errorf("StopAll = %d", n)
	}
	for end := time.Now().Add(3 * time.Second); alivePid(pid) && time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
	}
	if alivePid(pid) {
		t.Fatalf("ping.exe %d runs on after the stop key", pid)
	}
}

func TestCmdRunsACommandAsWritten(t *testing.T) {
	r := &Runner{Workdir: t.TempDir(), Shell: "cmd"}
	res := r.Run(context.Background(), Spec{Job: "j-win06", Command: `echo a "b c" & exit /b 3`, Timeout: 30 * time.Second})
	if res.Exit != 3 || !strings.Contains(res.Text, `a "b c"`) {
		t.Fatalf("result %+v", res)
	}
}
